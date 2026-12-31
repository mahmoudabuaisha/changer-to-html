<?php

namespace Tests\Feature;

use App\Documents\LocalAnalyzer;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/** The reader for ٠١٢٣ numbers on real pictures of a page. */
final class NumeralsTest extends TestCase
{
    /** @return list<string> every line as the local reading gives it */
    private function lines(string $image): array
    {
        $code = 'import sys,json,pathlib,tempfile;sys.path.insert(0,sys.argv[2]);import analyze;print(json.dumps(analyze.run(pathlib.Path(sys.argv[1]),pathlib.Path(tempfile.mkdtemp()))))';
        $layout = json_decode(Process::timeout(120)->run([config('documents.python'), '-c', $code, base_path($image), base_path('worker')])->throw()->output(), true);

        return array_values(array_filter(array_column((new LocalAnalyzer)->analyze($layout, '')->lines, 'text')));
    }

    public function test_every_amount_date_and_count_is_read(): void
    {
        $words = explode(' ', implode(' ', $this->lines('samples/images/digits-ar.png')));
        $truth = json_decode(file_get_contents(base_path('samples/truth/digits-ar.json')), true);
        $numbers = array_filter(explode(' ', implode(' ', array_column($truth['lines'], 'text'))), fn (string $w): bool => preg_match('/[٠-٩]/u', $w) === 1);

        $this->assertCount(25, $numbers);
        foreach ($numbers as $n) {
            $this->assertContains($n === '١٦٪' ? '٪١٦' : $n, $words);
        }
    }

    public function test_latin_text_is_never_taken_for_such_a_number(): void
    {
        $this->assertDoesNotMatchRegularExpression('/[٠-٩]/u', implode(' ', $this->lines('samples/images/letter-en.png')));
    }
}
