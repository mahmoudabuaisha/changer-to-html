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
        $western = self::western($layout['segments']);
        foreach ($layout['segments'] as $segment) {
            $readings = array_column($segment['readings'], 'text', 'engine');
            $parts = array_map(fn (array $r): array => $western ? array_diff_key($r, ['numerals' => 0]) : $r, $segment['parts'] ?? [$readings]);
            $text = $readings['pdf_text'] ?? implode(' ', array_filter(array_map($this->pick(...), $parts), fn (string $t): bool => $t !== ''));
            $lines[$segment['id']] = ['text' => $text === '' ? null : $text, 'role' => null, 'alternatives' => []];
        }

        return new Analysis($lines, 'ocr', self::kind(implode(' ', array_filter(array_column($lines, 'text'))), $layout['page']['renderMode'] ?? 'clean'));
    }

    /**
     * Whether the page is plainly written with 0123, so that a lone "٩٥" on it is a worn 105.
     *
     * @param  list<array<string, mixed>>  $segments
     */
    private static function western(array $segments): bool
    {
        [$western, $eastern] = [0, 0];
        foreach ($segments as $segment) {
            foreach ($segment['parts'] ?? [array_column($segment['readings'], 'text', 'engine')] as $r) {
                if (isset($r['numerals'])) {
                    $eastern++;
                } elseif (preg_match('/[0-9]/', $r['tesseract'] ?? '') && $r['tesseract'] === ($r['paddle_words'] ?? null)) {
                    $western++;
                }
            }
        }

        return $western >= 5 && $western > 3 * $eastern;
    }

    /** Judged by the words such documents carry. It only names the document; nothing is read differently for it. */
    private static function kind(string $text, string $mode): string
    {
        if ($mode === 'layered') {
            return 'brochure';
        }
        $words = [
            'quotation' => '/عرض سعر|عرض أسعار|\bquot(e|ation)\b/ui',
            'invoice' => '/فاتورة|\binvoice\b/ui',
            'contract' => '/(?<!\p{L})(عقد|اتفاقية)(?!\p{L})|الطرف الأول|\b(contract|agreement)\b/ui',
            'letter' => '/تحية طيبة|وتفضلوا|حضرة|\bdear\b|\bsincerely\b|\bregards\b/ui',
            'form' => '/نموذج|استمارة|(?<!\p{L})طلب|\b(form|application)\b/ui',
        ];
        foreach ($words as $kind => $pattern) {
            if (preg_match($pattern, $text)) {
                return $kind;
            }
        }

        return 'other';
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
        if (isset($r['numerals'])) {
            return $r['numerals']; // the only engine made for ٠١٢٣; without a second voice it stays doubtful
        }
        // Paddle often drops the space between a number and the word after it.
        $r = array_map(fn (string $t): string => preg_replace('/(?<=[\d%])(?=[\x{0620}-\x{064A}]{2})/u', ' ', $t) ?? $t, $r);
        $tess = Words::split($r['tesseract']);
        $line = Words::split($r['paddle']);
        $word = Words::split($r['paddle_words']);
        $keys = fn (array $w): array => array_map(Words::key(...), $w);

        if ($tess !== [] && in_array($keys($tess), [$keys($line), $keys($word)], true)) {
            return implode(' ', $tess);
        }
        $mixed = Words::hasDigit($r['tesseract'].$r['paddle_words']) || Words::hasLatin($r['paddle'].$r['paddle_words']);
        if ($line !== [] && (! $mixed || (Words::hasArabic($r['paddle']) && max(count($tess), count($line)) >= self::LONG_LINE && ! preg_match('/[٠-٩]/u', implode(' ', $r))))) {
            return implode(' ', $this->merged($line, $tess, $word));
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
                // One engine saw only a part of the number.
                Words::hasDigit($t) && Words::hasDigit($p) && str_contains($p, $t) => $p,
                Words::hasDigit($t) && Words::hasDigit($p) && str_contains($t, $p) => $t,
                in_array(Words::key($t), self::LEXICON, true) => $t,
                in_array(Words::key($p), self::LEXICON, true) => $p,
                $this->known($t) !== $this->known($p) => $this->known($t) ? $t : $p,
                in_array(Words::key($t), $seen, true) => $t,
                in_array(Words::key($p), $seen, true) => $p,
                Words::hasArabic($p) => $p,
                default => $t,
            };
        }

        return implode(' ', $out);
    }

    /** From this many words on, the engines are compared word by word along the line. */
    private const LONG_LINE = 6;

    /** @var array<string, int>|null */
    private static ?array $dictionary = null;

    /** Arabic words Tesseract itself ships with. They settle which of two readings is a word; they never add one. */
    private function known(string $word): bool
    {
        $file = base_path('worker/models/ara.words');
        self::$dictionary ??= is_file($file) ? array_flip(file($file, FILE_IGNORE_NEW_LINES) ?: []) : [];
        $key = Words::key($word);

        return in_array($key, self::LEXICON, true) || (mb_strlen($key) > 1 && isset(self::$dictionary[$key]));
    }

    /**
     * Goes along the line and takes each word from the engine that read it better. Paddle reads Arabic well but
     * leaves numbers out of long lines; Tesseract keeps them but sometimes sees Latin letters in Arabic words.
     *
     * @param  list<string>  $line  Paddle on the whole line
     * @param  list<string>  $tess
     * @param  list<string>  $word  Paddle on each word alone
     * @return list<string>
     */
    private function merged(array $line, array $tess, array $word): array
    {
        $line = self::unjoined($line, $tess);
        $tess = self::unjoined($tess, $line);
        $third = array_map(Words::key(...), $word);
        $pairs = self::aligned($line, $tess);
        $same = count(array_filter($pairs, fn (array $p): bool => $p[0] !== null && $p[1] !== null && Words::key($p[0]) === Words::key($p[1])));
        $reliable = $same * 2 >= count($line);
        $out = [];
        foreach ($pairs as $i => [$l, $t]) {
            $before = $pairs[$i - 1] ?? null;
            if ($l === null) {
                $supported = in_array(Words::key($t), $third, true);
                if ($supported || ($reliable && ((Words::hasDigit($t) && trim($t, '0٠.,') !== '') || (Words::hasArabic($t) && $this->known($t))))) {
                    // "18,500.00 oun": the unit was seen as a Latin word, which turned the pair around.
                    $turned = Words::hasDigit($t) && $before !== null && Words::hasLatin($before[1] ?? '') && Words::hasArabic($before[0] ?? '');
                    array_splice($out, $turned ? -1 : count($out), 0, [$t]);
                }

                continue;
            }
            if ($t === null || Words::key($l) === Words::key($t)) {
                $out[] = $this->punctuated($l, [...($t === null ? $tess : [$t]), ...$word]);

                continue;
            }
            $score = fn (string $w): float => (in_array(Words::key($w), self::LEXICON, true) ? 4 : 0) + ($this->known($w) ? 2 : 0) + (in_array(Words::key($w), $third, true) ? 1.5 : 0) + (Words::hasDigit($w) && $reliable ? 3 : 0) - (Words::hasLatin($w) && ! Words::hasLatin($l) ? 3 : 0) + mb_strlen(Words::key($w)) * .1;
            $out[] = $score($t) > $score($l) ? $t : $this->punctuated($l, preg_match('/[:،,;.]$/u', $t, $m) && ! preg_match('/[:،,;.]$/u', $l) ? [$l.$m[0]] : []);
        }

        return $out;
    }

    /**
     * Splits a word that is two words of the other reading written together.
     *
     * @param  list<string>  $words
     * @param  list<string>  $other
     * @return list<string>
     */
    private static function unjoined(array $words, array $other): array
    {
        $pairs = [];
        for ($i = 1; $i < count($other); $i++) {
            $pairs[Words::key($other[$i - 1].$other[$i])] = mb_strlen($other[$i - 1]);
        }
        $out = [];
        foreach ($words as $w) {
            $at = in_array($w, $other, true) ? null : $pairs[Words::key($w)] ?? null;
            array_push($out, ...($at === null ? [$w] : [mb_substr($w, 0, $at), mb_substr($w, $at)]));
        }

        return $out;
    }

    /**
     * @param  list<string>  $a
     * @param  list<string>  $b
     * @return list<array{?string, ?string}>
     */
    private static function aligned(array $a, array $b): array
    {
        [$n, $m] = [count($a), count($b)];
        $gap = .62;
        $cost = [];
        for ($i = 0; $i <= $n; $i++) {
            for ($j = 0; $j <= $m; $j++) {
                $cost[$i][$j] = $i === 0 || $j === 0 ? ($i + $j) * $gap : min($cost[$i - 1][$j] + $gap, $cost[$i][$j - 1] + $gap, $cost[$i - 1][$j - 1] + self::distance($a[$i - 1], $b[$j - 1]));
            }
        }
        $out = [];
        for ($i = $n, $j = $m; $i > 0 || $j > 0;) {
            if ($i > 0 && $j > 0 && abs($cost[$i][$j] - $cost[$i - 1][$j - 1] - self::distance($a[$i - 1], $b[$j - 1])) < 1e-9) {
                $out[] = [$a[--$i], $b[--$j]];
            } elseif ($i > 0 && abs($cost[$i][$j] - $cost[$i - 1][$j] - $gap) < 1e-9) {
                $out[] = [$a[--$i], null];
            } else {
                $out[] = [null, $b[--$j]];
            }
        }

        return array_reverse($out);
    }

    /** 0 for the same word, 1 for words with nothing in common, a little more when only one of them is a number. */
    private static function distance(string $a, string $b): float
    {
        [$x, $y] = [mb_str_split(Words::key($a)), mb_str_split(Words::key($b))];
        if ($x === $y) {
            return 0;
        }
        if (Words::hasDigit($a) !== Words::hasDigit($b)) {
            return 1.3;
        }
        $row = range(0, count($y));
        foreach ($x as $i => $c) {
            $next = [$i + 1];
            foreach ($y as $j => $d) {
                $next[] = min($row[$j + 1] + 1, $next[$j] + 1, $row[$j] + (int) ($c !== $d));
            }
            $row = $next;
        }

        return end($row) / max(count($x), count($y), 1);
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
