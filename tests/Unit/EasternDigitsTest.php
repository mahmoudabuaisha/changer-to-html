<?php

namespace Tests\Unit;

use App\Documents\LocalAnalyzer;
use App\Documents\ValueParser;
use App\Documents\Words;
use Tests\TestCase;

/** Numbers written with ٠١٢٣ digits, as the engines hand them over. */
final class EasternDigitsTest extends TestCase
{
    public function test_the_same_number_under_other_codes_is_the_same_word(): void
    {
        $this->assertSame(Words::key('٤٥٫٥٠'), Words::key('٤٥،٥۰'));
        $this->assertSame(Words::key('٪٥'), Words::key('٥٪'));
        $this->assertNotSame(Words::key('١٬٢٣٤'), Words::key('١٫٢٣٤'), 'a thousands mark is not a decimal mark');
        $this->assertNotSame(Words::key('٤٥٫٥٠'), Words::key('٤٠٫٥٠'));
    }

    public function test_a_line_in_pieces_takes_each_number_from_its_own_reader(): void
    {
        $r = fn (string $t): array => ['tesseract' => $t, 'paddle' => $t, 'paddle_words' => $t];
        $layout = ['page' => [], 'segments' => [['id' => 's1',
            'readings' => [['engine' => 'tesseract', 'text' => 'خصم 70', 'confidence' => .6]],
            'parts' => [$r('خصم'), ['tesseract' => '70', 'paddle' => '٪o', 'paddle_words' => '٪o', 'numerals' => '٪٥']]]]];

        $this->assertSame('خصم ٪٥', (new LocalAnalyzer)->analyze($layout, '')->lines['s1']['text']);
    }

    public function test_amounts_keep_their_marks_and_become_exact_values(): void
    {
        $ils = ['code' => 'ILS', 'minorDigits' => 2, 'display' => 'شيكل'];
        [$kind, $value] = ValueParser::parse('١٠٬٤٤٠٫٠٠', $ils);
        $this->assertSame(['money', 1044000, 'arabic_indic', '٬', '٫'], [$kind, $value['amountMinor'], $value['format']['digits'], $value['format']['groupSeparator'], $value['format']['decimalSeparator']]);
        $this->assertSame('2026-11-20', ValueParser::parse('٢٠/١١/٢٠٢٦', null)[1]['iso']);
    }

    public function test_a_page_written_with_0123_keeps_them(): void
    {
        $same = fn (string $t, string $id): array => ['id' => $id, 'readings' => array_map(fn (string $e): array => ['engine' => $e, 'text' => $t], ['tesseract', 'paddle', 'paddle_words'])];
        $worn = ['id' => 'w', 'readings' => [], 'parts' => [['tesseract' => '10', 'paddle' => '105', 'paddle_words' => '105', 'numerals' => '٩٥']]];
        $clear = array_map(fn (int $n): array => $same((string) $n, "s$n"), [10, 35, 240, 40, 500]);

        $this->assertSame('105', (new LocalAnalyzer)->analyze(['segments' => [...$clear, $worn]], '')->lines['w']['text']);
        $this->assertSame('٩٥', (new LocalAnalyzer)->analyze(['segments' => [$worn]], '')->lines['w']['text']);
    }
}
