<?php

namespace Tests\Feature;

use App\Documents\DocumentAnalyzer;
use App\Documents\PipelineException;
use App\Documents\Toolbox;
use App\Models\Document;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Process;
use Tests\Support\ScriptedAnalyzer;
use Tests\TestCase;

/** Digital PDFs, bad photos and files with several pages, through the real pipeline. */
class RealInputsTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, mixed> */
    private function convert(string $file, string $status = 'ready'): array
    {
        $id = $this->post('/api/documents', ['file' => $this->upload($file, (string) file_get_contents(base_path((is_file(base_path("samples/files/$file")) ? 'samples/files/' : 'samples/images/').$file)))])->assertCreated()->json('id');
        $doc = $this->getJson("/api/documents/$id")->assertOk()->json();
        $this->assertSame($status, $doc['status'], (string) $doc['error']);

        return $doc;
    }

    /**
     * @param  array<string, mixed>  $page
     * @return list<string>
     */
    private function lines(array $page): array
    {
        $out = [];
        foreach ($page['elements'] as $e) {
            foreach ($e['body']['lines'] ?? [] as $l) {
                $out[] = trim(implode('', array_map(fn (array $t): string => $t['text'].($t['spaceAfter'] ? ' ' : ''), $l['tokens'])));
            }
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $page
     * @return list<array<string, mixed>>
     */
    private function tokens(array $page): array
    {
        return collect($page['elements'])->flatMap(fn (array $e): array => $e['body']['lines'] ?? [])->flatMap(fn (array $l): array => $l['tokens'])->all();
    }

    private function assertNoSilentErrors(array $page, string $truth): void
    {
        $true = implode(' ', array_column(json_decode((string) file_get_contents(base_path("samples/truth/$truth.json")), true)['lines'], 'text'));
        foreach ($this->tokens($page) as $t) {
            if (in_array($t['kind'], ['money', 'date', 'number', 'percent', 'code'], true) && $t['evidence']['review'] === 'ok') {
                $this->assertStringContainsString($t['text'], $true);
            }
        }
    }

    public function test_a_pdf_from_another_program_is_read_from_its_own_text(): void
    {
        $page = $this->convert('digital-office.pdf')['model']['pages'][0];
        $this->assertSame('digital_pdf', $page['sourceKind']);
        $lines = $this->lines($page);
        foreach (['عرض سعر رقم QT-2026-0088', 'السادة بلدية الوادي الأخضر', 'التاريخ: 21/05/2026', 'أعمال دهان الطابق الأول', 'لافتات إرشادية Signs', '2,160.00', 'الإجمالي 4,197.50 شيكل لا غير', 'هذا العرض صالح لمدة ثلاثين يوما من تاريخه.'] as $want) {
            $this->assertContains($want, $lines);
        }
        $this->assertSame([], array_filter($this->tokens($page), fn (array $t): bool => $t['evidence']['review'] !== 'ok'));
    }

    public function test_a_garbled_text_layer_is_refused(): void
    {
        $page = $this->convert('garbled-text-ar.pdf')['model']['pages'][0];
        $this->assertSame('scan', $page['sourceKind']);
        $this->assertContains('رقم الفاتورة: INV-2026-0147', $this->lines($page));
        $this->assertNoSilentErrors($page, 'invoice-ar');
    }

    public function test_a_password_is_reported(): void
    {
        $this->assertSame('pdf_locked', $this->convert('locked.pdf', 'failed')['error']);
    }

    public function test_a_file_mixes_digital_and_scanned_pages(): void
    {
        $doc = $this->convert('mixed-3-pages.pdf');
        $pages = $doc['model']['pages'];
        $this->assertSame(['digital_pdf', 'scan', 'digital_pdf'], array_column($pages, 'sourceKind'));
        $this->assertSame(3, $doc['page_count']);
        $this->assertContains('Digital thermometer', $this->lines($pages[1]));
        $this->assertNoSilentErrors($pages[1], 'invoice-en');

        $pdf = $this->get("/api/documents/{$doc['id']}/export?format=pdf")->assertOk()->baseResponse->getFile()->getPathname();
        $this->assertStringContainsString('3', Process::run([config('documents.python'), '-c', 'import sys,pypdfium2;print(len(pypdfium2.PdfDocument(sys.argv[1])))', $pdf])->output());
    }

    public function test_letters_written_on_top_of_each_other_are_read(): void
    {
        $lines = $this->lines($this->convert('faint-mixed.jpg')['model']['pages'][0]);
        $this->assertContains('المجموع Subtotal', $lines);
        $this->assertContains('المجموع Total', $lines);
        $this->assertContains('شكرا لكم Thank you', $lines);
    }

    public function test_corners_that_fit_no_lens_do_not_squeeze_the_page(): void
    {
        $code = 'import sys;sys.path.insert(0,"worker");import numpy as np,clean;'
            .'print(round(clean.page_shape(np.float32([[500,420],[2580,500],[2660,3580],[320,3500]]),(4032,3024)),3),round(clean.page_shape(np.float32([[1000,300],[2000,300],[2000,3300],[1000,3300]]),(4032,3024)),3))';
        $this->assertSame('1.414 3.0', trim(Process::path(base_path())->run([config('documents.python'), '-c', $code])->output()));
    }

    public function test_creased_paper_keeps_its_tables_and_gains_no_stains(): void
    {
        $page = $this->convert('creased-boxed.jpg')['model']['pages'][0];
        $tables = array_values(array_filter($page['elements'], fn (array $e): bool => $e['type'] === 'table'));
        $this->assertSame([[5, 6], [2, 4]], array_map(fn (array $t): array => [count($t['columns']), count($t['rows'])], $tables));
        foreach ($page['elements'] as $e) {
            $this->assertNull($e['type'] === 'cell' ? $e['style']['fill'] : null);
        }
        $lines = $this->lines($page);
        foreach (['فاتورة مبيعات', 'معكرونة بالدجاج', '105', '240', 'الإجمالي'] as $want) {
            $this->assertContains($want, $lines);
        }
        $this->assertNotContains('[؟]', $lines);
        $this->assertNoSilentErrors($page, 'boxed-ar');
        // Spread ink is not bold type: only the name of the restaurant and the title are bold on this page.
        $bold = array_filter($page['elements'], fn (array $e): bool => ($e['body']['style']['fontWeight'] ?? 400) >= 600);
        $this->assertEqualsCanonicalizing(['مطعم السنديان', 'فاتورة مبيعات'], $this->lines(['elements' => $bold]));
    }

    public function test_a_photo_is_straightened_and_its_corners_can_be_changed(): void
    {
        $doc = $this->convert('photo-en.jpg');
        $page = $doc['model']['pages'][0];
        $this->assertSame('photo', $page['sourceKind']);
        foreach ([[520, 380], [2700, 560], [2520, 3640], [300, 3480]] as $i => [$x, $y]) {
            $this->assertEqualsWithDelta($x, $page['source']['corners'][$i][0], 8);
            $this->assertEqualsWithDelta($y, $page['source']['corners'][$i][1], 8);
        }
        $this->assertNoSilentErrors($page, 'invoice-en');
        $url = "/api/documents/{$doc['id']}/pages/1/corners";

        $this->postJson($url, ['revision' => 1, 'corners' => [[520, 380], [2520, 3640], [2700, 560], [300, 3480]]])->assertStatus(422);
        $this->postJson($url, ['revision' => 9, 'corners' => $page['source']['corners']])->assertStatus(409);
        $this->postJson("/api/documents/{$doc['id']}/pages/2/corners", ['revision' => 1, 'corners' => $page['source']['corners']])->assertNotFound();

        $chosen = [[525, 385], [2695, 563], [2517, 3636], [304, 3476]];
        $this->postJson($url, ['revision' => 1, 'corners' => $chosen])->assertStatus(202);
        $after = $this->getJson("/api/documents/{$doc['id']}")->json();
        $this->assertSame(['ready', null, 2], [$after['status'], $after['error'], $after['revision']]);
        $source = $after['model']['pages'][0]['source'];
        $this->assertSame('user', $source['cornersChosenBy']);
        $this->assertEquals($chosen, $source['corners']);
        $this->assertSame([], array_intersect(array_column($this->tokens($page), 'id'), array_column($this->tokens($after['model']['pages'][0]), 'id')), 'ids are never reused');

        // Corners around bare desk hold no text. The finished document must survive that.
        $this->postJson($url, ['revision' => 2, 'corners' => [[20, 3700], [900, 3700], [900, 4000], [20, 4000]]])->assertStatus(202);
        $kept = $this->getJson("/api/documents/{$doc['id']}")->json();
        $this->assertSame('ready', $kept['status']);
        $this->assertNotNull($kept['error']);
        $this->assertSame($after['model'], $kept['model']);
        $this->get("/api/documents/{$doc['id']}/pages/1/clean")->assertOk();
        $this->assertSame(1, Document::count());
    }

    public function test_a_design_keeps_its_artwork_and_the_mode_can_be_changed(): void
    {
        $doc = $this->convert('brochure-ar.png');
        $page = $doc['model']['pages'][0];
        $this->assertSame(['layered', 'auto', 'brochure'], [$page['renderMode'], $page['renderModeChosenBy'], $page['documentKind']]);
        $this->assertNotNull($page['background']['asset']);
        $this->get("/api/documents/{$doc['id']}/assets/".substr($page['background']['asset'], 7))->assertOk();
        $this->assertCount(1, array_filter($page['elements'], fn (array $e): bool => $e['type'] === 'qr'));

        $url = "/api/documents/{$doc['id']}/pages/1/mode";
        $this->postJson($url, ['revision' => 1, 'mode' => 'photo'])->assertStatus(422);
        $this->postJson($url, ['revision' => 7, 'mode' => 'clean'])->assertStatus(409);
        $this->postJson($url, ['revision' => 1, 'mode' => 'clean'])->assertStatus(202);
        $after = $this->getJson("/api/documents/{$doc['id']}")->json();
        $this->assertSame(['ready', null, 2], [$after['status'], $after['error'], $after['revision']]);
        $now = $after['model']['pages'][0];
        $this->assertSame(['clean', 'user', null], [$now['renderMode'], $now['renderModeChosenBy'], $now['background']['asset']]);
    }

    public function test_marks_of_a_contract_are_separate_and_a_picture_is_checked_by_content(): void
    {
        $doc = $this->convert('contract-ar.png');
        $page = $doc['model']['pages'][0];
        $this->assertSame(['clean', 'contract'], [$page['renderMode'], $page['documentKind']]);
        $types = array_count_values(array_column($page['elements'], 'type'));
        $this->assertSame([2, 1], [$types['signature'], $types['stamp']]);
        $this->assertNoSilentErrors($page, 'contract-ar');

        $url = "/api/documents/{$doc['id']}/pages/1/pictures";
        $script = $this->upload('logo.png', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        $this->postJson($url, ['file' => $script])->assertStatus(422)->assertJsonPath('errors.file.0', 'unsupported_picture');
        $new = $this->postJson($url, ['file' => UploadedFile::fake()->image('logo.jpg', 60, 30)])->assertCreated()->json();
        $this->assertSame([60, 30], [$new['width'], $new['height']]);
        $this->get("/api/documents/{$doc['id']}/assets/".substr($new['asset'], 7))->assertOk()->assertHeader('Content-Type', 'image/png');
    }

    public function test_a_retry_continues_from_the_page_that_failed(): void
    {
        $analyzer = new ScriptedAnalyzer;
        $analyzer->failOn = 2;
        $this->app->instance(DocumentAnalyzer::class, $analyzer);
        $doc = $this->convert('mixed-3-pages.pdf', 'failed');
        $this->assertSame(['api_busy', 'read', 2], [$doc['error'], $doc['step'], $doc['page']]);
        $this->postJson("/api/documents/{$doc['id']}/retry")->assertOk();
        $this->getJson("/api/documents/{$doc['id']}")->assertJson(['status' => 'ready']);
        $this->assertSame(4, $analyzer->reads, 'page 1 is not read, or paid for, twice');
    }

    public function test_a_correction_from_the_comparison_is_applied_but_marked_for_review(): void
    {
        $analyzer = new ScriptedAnalyzer;
        $analyzer->differences = function (array $lines, int $time): array {
            $id = array_search('Digital thermometer', $lines, true);

            return $id === false ? [] : [['line' => $id, 'note' => 'كلمة مختلفة', 'corrected' => 'Digital barometer']];
        };
        $this->app->instance(DocumentAnalyzer::class, $analyzer);
        $page = $this->convert('faint-en.jpg')['model']['pages'][0];
        $this->assertContains('Digital barometer', $this->lines($page));
        $token = collect($this->tokens($page))->firstWhere('text', 'barometer');
        $this->assertSame('doubtful', $token['evidence']['review']);
        $this->assertContains('Digital thermometer', $token['evidence']['alternatives']);
        $this->assertSame('ok', collect($this->tokens($page))->firstWhere('text', 'Digital')['evidence']['review']);
        $this->assertLessThanOrEqual(3, $page['selfCheck']['rounds']);
        $this->assertSame(2, $analyzer->comparisons);
    }

    public function test_a_picture_of_only_part_of_a_page_is_converted(): void
    {
        // Cut through the table and saved small, as chat apps do. Its slanted borders are seen double.
        $file = tempnam(sys_get_temp_dir(), 'part').'.jpg';
        $code = 'import sys,cv2;i=cv2.imread(sys.argv[1]);h,w=i.shape[:2];i=i[int(h*.25):int(h*.33)];f=1280/w;cv2.imwrite(sys.argv[2],cv2.resize(i,None,fx=f,fy=f,interpolation=cv2.INTER_AREA),[1,60])';
        Process::run([config('documents.python'), '-c', $code, base_path('samples/images/digits-ar.png'), $file])->throw();
        $id = $this->post('/api/documents', ['file' => new UploadedFile($file, 'part.jpg', null, null, true)])->assertCreated()->json('id');
        $this->getJson("/api/documents/$id")->assertJson(['status' => 'ready']);
    }

    public function test_a_stopped_helper_names_the_place_but_not_the_content(): void
    {
        config(['documents.python' => PHP_BINARY]);
        $script = 'fwrite(STDERR, "Traceback (most recent call last):\n  File \"C:\\\\x\\\\worker\\\\analyze.py\", line 433, in run\nIndexError: secret name\n"); exit(1);';
        file_put_contents($file = base_path('worker/broken_test.php'), "<?php $script");
        try {
            app(Toolbox::class)->python('broken_test.php', []);
            $this->fail('It should have stopped');
        } catch (PipelineException $e) {
            $this->assertSame('helper_failed:analyze.py:433 IndexError', $e->getMessage());
        } finally {
            unlink($file);
        }
    }
}
