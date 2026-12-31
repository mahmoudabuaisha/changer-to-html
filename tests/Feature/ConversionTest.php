<?php

namespace Tests\Feature;

use App\Models\Document;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Process;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Runs the real pipeline: OpenCV, both OCR engines, font fitting, PDF export. */
class ConversionTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, mixed> */
    private function convert(string $sample, string $file = ''): array
    {
        $file = $file ?: "images/$sample.png";
        $id = $this->post('/api/documents', ['file' => $this->upload(basename($file), (string) file_get_contents(base_path("samples/$file")))])->assertCreated()->json('id');
        $doc = $this->getJson("/api/documents/$id")->assertOk()->json();
        $this->assertSame('ready', $doc['status'], (string) $doc['error']);

        return $doc;
    }

    /**
     * @param  array<string, mixed>  $model
     * @return list<array<string, mixed>>
     */
    private function tokens(array $model): array
    {
        $out = [];
        foreach ($model['pages'][0]['elements'] as $e) {
            foreach ($e['body']['lines'] ?? [] as $l) {
                array_push($out, ...$l['tokens']);
            }
        }

        return $out;
    }

    /** @return array<string, array{string, string}> sample and file */
    public static function checked(): array
    {
        return ['english mistakes' => ['checks-en', ''], 'arabic mistakes' => ['checks-ar', ''], 'tax per line' => ['line-tax-en', ''], 'arabic digits' => ['inclusive-ar', 'files/digital-inclusive-ar.pdf']];
    }

    /** Every planted mistake is reported, and nothing else. */
    #[DataProvider('checked')]
    public function test_planted_mistakes(string $sample, string $file): void
    {
        $model = $this->convert($sample, $file)['model'];
        $this->assertNotEmpty($model['formulas']);
        $found = json_decode(Process::input(json_encode($model))->run([config('documents.node'), '--no-warnings', base_path('tests/fixtures/findings.mjs')])->throw()->output(), true);
        $planted = json_decode((string) file_get_contents(base_path("samples/truth/$sample.json")), true)['findings'];
        $this->assertEqualsCanonicalizing($planted, array_column($found, 'kind'));
    }

    public function test_invoice_from_upload_to_edited_pdf(): void
    {
        $doc = $this->convert('invoice-ar-errors');
        $model = $doc['model'];
        $tokens = $this->tokens($model);

        // Mistakes in the original are transcribed, not repaired.
        $this->assertContains('445.00', array_column($tokens, 'text'));

        // No amount or date is wrong without being flagged.
        $truth = json_decode((string) file_get_contents(base_path('samples/truth/invoice-ar-errors.json')), true);
        $true = implode(' ', array_column($truth['lines'], 'text'));
        foreach ($tokens as $t) {
            if (in_array($t['kind'], ['money', 'date', 'number', 'percent', 'code'], true) && $t['evidence']['review'] === 'ok') {
                $this->assertStringContainsString($t['text'], $true);
            }
        }

        // Change one amount and save.
        foreach ($model['pages'][0]['elements'] as &$e) {
            foreach ($e['body']['lines'] ?? [] as $i => $l) {
                foreach ($l['tokens'] as $j => $t) {
                    if ($t['text'] === '445.00') {
                        $e['body']['lines'][$i]['tokens'][$j]['text'] = '435.00';
                        $e['body']['lines'][$i]['tokens'][$j]['evidence']['originalText'] = 'forged';
                        $edited = $t['id'];
                    }
                }
            }
        }
        unset($e);
        $this->putJson("/api/documents/{$doc['id']}", $model)->assertOk()->assertJson(['revision' => 2, 'changes' => 1]);
        $this->assertDatabaseHas('document_changes', ['token_id' => $edited, 'old_value' => '445.00', 'new_value' => '435.00', 'revision' => 2]);
        $stored = $this->getJson("/api/documents/{$doc['id']}")->json('model');
        $token = collect($this->tokens($stored))->firstWhere('id', $edited);
        $this->assertSame('445.00', $token['evidence']['originalText'], 'the record of the original cannot be rewritten');

        // A second window with the old revision is refused.
        $this->putJson("/api/documents/{$doc['id']}", $model)->assertStatus(409);

        $pdf = $this->get("/api/documents/{$doc['id']}/export?format=pdf")->assertOk()->assertHeader('Content-Type', 'application/pdf')->baseResponse->getFile()->getPathname();
        $text = Process::run([config('documents.python'), '-c', 'import sys,pypdfium2;print(pypdfium2.PdfDocument(sys.argv[1])[0].get_textpage().get_text_range())', $pdf])->output();
        $this->assertStringContainsString('435.00', $text);
        $this->assertStringNotContainsString('445.00', $text);
        foreach (['فاتورة ضريبية', 'المجموع الفرعي', 'لا غير', 'شواكل'] as $words) {
            $this->assertStringContainsString($words, $text);
        }
    }

    public function test_the_same_file_is_converted_once(): void
    {
        $first = $this->convert('invoice-en');
        $this->assertSame($first['id'], $this->convert('invoice-en')['id']);
        $this->assertSame(1, Document::count());
    }
}
