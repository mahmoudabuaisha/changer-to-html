<?php

namespace Tests\Feature;

use App\Documents\ChangeLog;
use App\Models\Document;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/** The files a user takes away, and what the settings page tells. */
class ExportTest extends TestCase
{
    use RefreshDatabase;

    private function python(string $code, string ...$args): string
    {
        return trim(Process::run([config('documents.python'), '-c', $code, ...$args])->throw()->output());
    }

    private function where(int $id, string $new): string
    {
        return collect(app(ChangeLog::class)->of(Document::find($id))['changes'])->firstWhere('new', $new)['where'];
    }

    /** @return array{int, array<string, mixed>} */
    private function convert(): array
    {
        $id = $this->post('/api/documents', ['file' => $this->upload('invoice-ar-errors.png', (string) file_get_contents(base_path('samples/images/invoice-ar-errors.png')))])->assertCreated()->json('id');

        return [$id, $this->getJson("/api/documents/$id")->assertJsonPath('status', 'ready')->json('model')];
    }

    private function fetch(string $url): string
    {
        return $this->get($url)->assertOk()->baseResponse->getFile()->getPathname();
    }

    public function test_images_html_and_summary(): void
    {
        [$id, $model] = $this->convert();
        $url = "/api/documents/$id";
        Document::whereKey($id)->update(['title' => 'فاتورة 1/2: "أ"']);

        // An image has the true size of the page at its resolution, and says so.
        $size = 'import sys;from PIL import Image;i=Image.open(sys.argv[1]);print(i.format,*i.size,round(i.info["dpi"][0]))';
        $this->assertSame('PNG 1240 1754 150', $this->python($size, $this->fetch("$url/export?format=png&dpi=150")));
        // Chromium's A4 is 209.9 mm wide, so a few of the 4961 dots are missing.
        $this->assertMatchesRegularExpression('/^JPEG 49(5[6-9]|6[01]) 701[56] 600$/', $this->python($size, $this->fetch("$url/export?format=jpg&dpi=600")));
        $this->assertStringNotContainsString('/', $this->get("$url/export?format=png&dpi=150")->baseResponse->getFile()->getFilename());

        // One file that needs nothing else and runs nothing.
        $html = (string) file_get_contents($this->fetch("$url/export?format=html"));
        $this->assertStringContainsString("default-src 'none'", $html);
        $this->assertDoesNotMatchRegularExpression('~<script|\son\w+=|(?:src|href)="(?!data:)|url\((?!data:)~i', $html);

        // Several pages come together, or one alone.
        $second = $model;
        $page = json_decode(str_replace(['"el_', '"tk_', '"row_', '"col_', '"pg_'], ['"el_b', '"tk_b', '"row_b', '"col_b', '"pg_b'], (string) json_encode($model['pages'][0])), true);
        $second['pages'][] = $page;
        $this->putJson($url, $second)->assertOk();
        $this->getJson($url)->assertJsonPath('page_count', 2);
        $this->assertSame('01.jpg 02.jpg', $this->python('import sys,zipfile;print(*zipfile.ZipFile(sys.argv[1]).namelist())', $this->fetch("$url/export?format=jpg&dpi=150")));
        $this->assertStringStartsWith('JPEG', $this->python($size, $this->fetch("$url/export?format=jpg&dpi=150&page=2")));
        foreach (['format=exe', 'format=png&dpi=9999', 'format=png&page=0', 'format=png&dpi=150&page=3'] as $bad) {
            $this->getJson("$url/export?$bad")->assertStatus(422);
        }
        $this->assertSame([], glob(Document::find($id)->dir('export-*.pdf')) ?: [], 'the PDF the images were drawn from is not left behind');
    }

    public function test_change_summary_lists_net_changes(): void
    {
        [$id, $model] = $this->convert();
        $url = "/api/documents/$id";
        $say = function (string $from, string $to) use (&$model, $url): void {
            foreach ($model['pages'][0]['elements'] as &$e) {
                foreach ($e['body']['lines'] ?? [] as $l => $line) {
                    foreach ($line['tokens'] as $t => $token) {
                        if ($token['text'] === $from) {
                            $e['body']['lines'][$l]['tokens'][$t]['text'] = $to;
                            $model['revision'] = $this->putJson($url, $model)->assertOk()->json('revision');

                            return;
                        }
                    }
                }
            }
            $this->fail("no $from");
        };
        $read = 'import sys,pypdfium2;p=pypdfium2.PdfDocument(sys.argv[1]);print(len(p),p[0].get_textpage().get_text_range())';
        $this->assertStringContainsString('Nothing in the text', $this->python($read, $this->fetch("$url/changes?locale=en")));
        $say('445.00', '4450.00');
        $say('4450.00', '435.00');
        $say('450.00', '99.99');
        $say('99.99', '450.00');
        $text = $this->python($read, $this->fetch("$url/changes?locale=ar"));
        $this->assertStringStartsWith('1 ', $text);
        $this->assertStringContainsString('445.00', $text);
        $this->assertStringContainsString('435.00', $text);
        $this->assertMatchesRegularExpression('/^2 .*145\.00 435\.00$/u', $this->where($id, '435.00'), 'an Arabic row is quoted as it is read');
        $this->assertStringNotContainsString('4450.00', $text, 'only the first and the last value count');
        $this->assertStringNotContainsString('99.99', $text);

        // Whatever the number of changes, it stays one page and says how many are missing.
        foreach ($model['pages'][0]['elements'] as &$e) {
            foreach ($e['body']['lines'] ?? [] as $l => $line) {
                foreach ($line['tokens'] as $t => $token) {
                    $e['body']['lines'][$l]['tokens'][$t]['text'] = "x$t";
                }
            }
        }
        $this->putJson($url, $model)->assertOk();
        $text = $this->python($read, $this->fetch("$url/changes?locale=en"));
        $this->assertStringStartsWith('1 ', $text);
        $this->assertMatchesRegularExpression('/do not fit on this page: \d+/', $text);
    }

    public function test_settings_never_show_the_key(): void
    {
        $this->getJson('/api/settings')->assertOk()->assertJson(['analyzer' => 'local', 'has_key' => false]);
        config(['documents.claude.key' => 'sk-secret-value']);
        $this->assertStringNotContainsString('sk-secret', $this->getJson('/api/settings')->assertJson(['has_key' => true])->content());
        $this->get('/settings')->assertOk();
    }
}
