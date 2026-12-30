<?php

namespace App\Documents;

/**
 * Works with no API key and sends nothing anywhere. It chooses between the two OCR engines word by
 * word; whatever they disagree on is marked doubtful later, when evidence is attached.
 */
final class LocalAnalyzer implements DocumentAnalyzer
{
    /** Common invoice words. Used only to choose between two readings, never to invent one. */
    private const LEXICON = ['فاتورة', 'ضريبية', 'رقم', 'الفاتورة', 'تاريخ', 'التاريخ', 'الإصدار', 'الاستحقاق', 'السادة', 'العميل', 'هاتف', 'البريد', 'مشتغل', 'مرخص', 'البيان', 'البند', 'الكمية', 'سعر', 'السعر', 'الوحدة', 'المجموع', 'الفرعي', 'الخصم', 'ضريبة', 'القيمة', 'المضافة', 'الإجمالي', 'المستحق', 'فقط', 'لا', 'غير', 'شكرا', 'لكم', 'فني', 'دعم', 'شارع', 'شركة', 'مركز', 'مؤسسة', 'ومئتان'];

    public function name(): string
    {
        return 'local';
    }

    public function analyze(array $layout, string $dir): Analysis
    {
        $lines = [];
        foreach ($layout['segments'] as $segment) {
            $readings = array_column($segment['readings'], 'text', 'engine');
            $text = $readings['pdf_text'] ?? $this->pick($readings);
            $lines[$segment['id']] = ['text' => $text === '' ? null : $text, 'role' => null, 'alternatives' => []];
        }

        return new Analysis($lines, 'ocr');
    }

    /** Nothing here can look at a picture and understand it. Positions are still measured. */
    public function compare(string $original, string $rendered, array $lines): Comparison
    {
        return new Comparison;
    }

    /** Spelling needs a language model. The interface says so instead of showing a clean result. */
    public function proofread(array $lines): Proofreading
    {
        return new Proofreading;
    }

    /** @param array<string, string> $r */
    public function pick(array $r): string
    {
        $tess = Words::split($r['tesseract']);
        $line = Words::split($r['paddle']);
        $word = Words::split($r['paddle_words']);
        $keys = fn (array $w): array => array_map(Words::key(...), $w);

        if ($tess !== [] && in_array($keys($tess), [$keys($line), $keys($word)], true)) {
            return implode(' ', $tess);
        }
        $mixed = Words::hasDigit($r['tesseract'].$r['paddle_words']) || Words::hasLatin($r['paddle'].$r['paddle_words']);
        if (! $mixed && $line !== []) {
            return implode(' ', array_map(fn (string $w): string => $this->punctuated($w, [...$tess, ...$word]), $line));
        }
        $whole = '/^-?\d{1,3}(?:,?\d{3})*\.\d{2,3}-?$/';
        if (preg_match($whole, $r['paddle']) && count($tess) > 1 && count($word) > 1) {
            return $r['paddle']; // the others broke one amount into pieces
        }
        // Words in a different order cannot be compared one by one.
        $inPlace = count(array_intersect_assoc($keys($tess), $keys($word)));
        $shuffled = count(array_intersect($keys($tess), $keys($word))) > $inPlace;
        if (count($tess) !== count($word) || $shuffled) {
            return $this->best([[$tess, $r['tesseract']], [$line, $r['paddle']], [$word, $r['paddle_words']]], $keys);
        }
        $seen = $keys($line);
        $out = [];
        foreach ($tess as $i => $t) {
            $p = $word[$i];
            $out[] = match (true) {
                Words::key($t) === Words::key($p) => mb_strlen($t) >= mb_strlen($p) ? $t : $p,
                in_array(Words::key($t), self::LEXICON, true) => $t,
                in_array(Words::key($p), self::LEXICON, true) => $p,
                in_array(Words::key($t), $seen, true) => $t,
                in_array(Words::key($p), $seen, true) => $p,
                Words::hasArabic($p) => $p,
                default => $t,
            };
        }

        return implode(' ', $out);
    }

    /**
     * The reading whose words are best supported by the others or by the lexicon.
     *
     * @param  list<array{list<string>, string}>  $candidates
     * @param  callable(list<string>): list<string>  $keys
     */
    private function best(array $candidates, callable $keys): string
    {
        [$top, $choice] = [-INF, ''];
        foreach ($candidates as $i => [$words, $text]) {
            $support = array_merge(self::LEXICON, ...array_map(fn (array $c): array => $keys($c[0]), array_values(array_diff_key($candidates, [$i => 0]))));
            // Engines sometimes join two words, so a longer word also counts when found inside another reading.
            $joined = implode(' ', array_column(array_diff_key($candidates, [$i => 0]), 1));
            $repeats = count($words) - count(array_unique($words));
            $score = $words === [] ? -INF : -2 * $repeats;
            foreach ($keys($words) as $w) {
                $score += in_array($w, $support, true) || (mb_strlen($w) > 2 && str_contains($joined, $w)) ? 1 : -1;
            }
            if ($score > $top) {
                [$top, $choice] = [$score, $text];
            }
        }

        return $choice;
    }

    /** @param list<string> $others */
    private function punctuated(string $word, array $others): string
    {
        foreach ($others as $o) {
            if (mb_strlen($o) > mb_strlen($word) && Words::key($o) === Words::key($word)) {
                return $o;
            }
        }

        return $word;
    }

    /** Common commands are understood in the browser. Anything else needs Claude. */
    public function interpret(string $sentence, array $lines, string $today): Command
    {
        throw new PipelineException('needs_key');
    }
}
