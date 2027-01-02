<?php

namespace App\Documents;

/** Combines measured geometry with the text that was read into the document model. */
final class DocumentBuilder
{
    /** One token may hold spaces only when it is a single value: a phone number or a written date. */
    private const COMPOUND = '/(?-i:[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?!\S))|\+?\d[\d\-]*(?: \d[\d\-]*)*-\d[\d\-]*(?: \d+)*|\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}|\S+/iu';

    /** A wrong word is a nuisance; a wrong amount, date or account number is money. These need one engine to be sure as well. */
    private const STRICT = ['money', 'number', 'percent', 'date', 'code'];

    private const SURE = 0.7;

    private int $next = 0;

    private string $scope = '';

    public function __construct(private readonly Toolbox $tools) {}

    /**
     * @param  array<string, mixed>  $layout
     * @param  array{originalImage: string, cleanImage: string, fileHash: string, pageIndex: int}  $source
     * @param  array{kind: string, corners: ?list<array{float, float}>, chosenBy: string, matrix: list<float>, modeChosenBy?: string}  $clean
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @param  string  $scope  put into every id, so a page converted again never reuses an id
     */
    public function page(array $layout, Analysis $analysis, int $n, array $source, array $clean, ?array $currency, string $scope): BuiltPage
    {
        [$this->next, $this->scope] = [0, $scope];
        [$arabic, $latin] = self::letters(implode(' ', array_filter(array_column($analysis->lines, 'text'))));
        $direction = $arabic * 2 >= $latin ? 'rtl' : 'ltr';

        $lines = [];
        foreach ($layout['segments'] as $s) {
            $read = $analysis->lines[$s['id']];
            // A verified text layer is exact, so it wins over any reading of the picture.
            $printed = array_column($s['readings'], 'text', 'engine')['pdf_text'] ?? null;
            $text = $printed ?? $read['text'] ?? '[؟]';
            // On an Arabic page a Latin label can stand on the right of its value: "PS92 0000 :IBAN" says "IBAN: PS92 0000".
            $label = $direction === 'rtl' && ! Words::hasArabic($text) && preg_match('/^([^:]*[^:\s])\s+:(\p{Latin}[\p{Latin} .]*)$/u', $text, $p) === 1;
            $text = $label ? "{$p[2]}: {$p[1]}" : $text;
            $dir = $label || Words::hasArabic($text) || ! Words::hasLatin($text) ? $direction : 'ltr';
            if ($direction === 'ltr' && Words::hasArabic($text) && ! Words::hasLatin($text)) {
                $dir = 'rtl';
            }
            $lines[$s['id']] = ['id' => $s['id'], 'direction' => $dir, 'ink' => $s['ink'], 'coverage' => $s['coverage'], 'row' => $s['cell'] === null ? null : "{$s['cell'][0]}-{$s['cell'][1]}", 'tokens' => $this->tokens($text, $dir, $s, $read, $analysis->source, $currency)];
        }
        $fit = $lines === [] ? ['family' => 'Cairo', 'lines' => []] : json_decode($this->tools->node('fit.mjs', ['lines' => array_values($lines)]), true, 64, JSON_THROW_ON_ERROR);

        $scale = $layout['page']['widthPx'] / $layout['page']['widthMm'];
        $elements = [];
        foreach ($layout['panels'] as $p) {
            $elements[] = $this->element('shape', $p['box'], $p['px'], 0, ['fill' => $p['color']]) + ['shape' => 'rect', 'svgPath' => null, 'stroke' => null];
        }
        foreach ($layout['pictures'] as $p) {
            $elements[] = $this->element('image', $p['box'], $p['px'], 1) + ['kind' => 'logo', 'alt' => '', 'asset' => $p['asset'], 'crop' => null];
        }
        foreach ($layout['marks'] ?? [] as $m) {
            $elements[] = $this->element($m['kind'], $m['box'], $m['px'], 3) + ($m['kind'] === 'qr' ? ['symbology' => 'qr', 'payload' => null] : []) + ['asset' => $m['asset'], 'crop' => null];
        }
        foreach ($layout['ticks'] ?? [] as $t) {
            $elements[] = $this->element('shape', $t['box'], $t['px'], 1) + ['shape' => 'rect', 'svgPath' => null, 'stroke' => $t['stroke'], 'checked' => $t['checked'], 'tickColor' => $t['tick'] ?? $t['stroke']['color']];
        }
        foreach ($layout['rules'] as $r) {
            [$a, $b] = [$r['from'], $r['to']];
            $w = $r['stroke']['widthMm'];
            $box = ['x' => min($a[0], $b[0]), 'y' => min($a[1], $b[1]), 'w' => max(abs($a[0] - $b[0]), $w), 'h' => max(abs($a[1] - $b[1]), $w)];
            $elements[] = $this->element('line', $box, null, 1) + $r;
        }

        $inCells = [];
        $free = [];
        foreach ($layout['segments'] as $s) {
            $line = $lines[$s['id']] + ['color' => $s['color'], 'px' => $s['inkPx'], 'fit' => $fit['lines'][$s['id']] ?? null];
            if ($line['fit'] === null) {
                continue;
            }
            $s['cell'] === null ? $free[] = $line : $inCells[implode('-', $s['cell'])][] = $line;
        }
        foreach ($layout['tables'] as $i => $t) {
            array_push($elements, ...$this->table($t, $i, $inCells, $direction, $fit['family'], $scale));
        }
        $edgeL = min(array_map(fn (array $l): float => $l['ink']['x'], $free) ?: [0]);
        $edgeR = max(array_map(fn (array $l): float => $l['ink']['x'] + $l['ink']['w'], $free) ?: [0]);
        foreach (Paragraphs::group($free) as $group) {
            $f = $group[0]['fit'];
            $x = min(array_map(fn (array $l): float => $l['fit']['left'], $group));
            $right = max(array_map(fn (array $l): float => $l['fit']['left'] + $l['fit']['width'], $group));
            $y = $f['baseline'] - $f['sizeMm'] * 1.1;
            $box = ['x' => round($x, 3), 'y' => round($y, 3), 'w' => round($right - $x, 3), 'h' => round(end($group)['fit']['baseline'] + $f['sizeMm'] * .4 - $y, 3)];
            // Text sitting on the far margin is anchored there, so a longer value grows inwards.
            $l = $group[0];
            $atL = $l['ink']['x'] - $edgeL < 1.5;
            $atR = $edgeR - $l['ink']['x'] - $l['ink']['w'] < 1.5;
            $side = $l['direction'] === 'rtl' ? ($atL && ! $atR ? 'left' : 'right') : ($atR && ! $atL ? 'right' : 'left');
            $px = [min(array_column(array_column($group, 'px'), 0)), $l['px'][1]];
            $px = [...$px, max(array_map(fn (array $g): float => $g['px'][0] + $g['px'][2], $group)) - $px[0], max(array_map(fn (array $g): float => $g['px'][1] + $g['px'][3], $group)) - $px[1]];
            $elements[] = $this->element('text', $box, $px, 2) + ['body' => $this->body($group, $box, count($group) > 1 ? ($l['direction'] === 'rtl' ? 'right' : 'left') : $side, $fit['family'], $scale)];
        }

        $page = $layout['page'];
        $k = [$page['widthMm'] / $page['widthPx'], $page['heightMm'] / $page['heightPx'], 1];

        return new BuiltPage([
            'id' => 'pg_'.trim($scope, 'x'), 'widthMm' => $page['widthMm'], 'heightMm' => $page['heightMm'],
            'orientation' => $page['heightMm'] >= $page['widthMm'] ? 'portrait' : 'landscape', 'direction' => $direction,
            'sourceKind' => $clean['kind'], 'documentKind' => $analysis->documentKind, 'renderMode' => $page['renderMode'] ?? 'clean', 'renderModeChosenBy' => $clean['modeChosenBy'] ?? 'auto',
            'background' => ['color' => $page['color'], 'asset' => $page['background'] ?? null],
            'source' => $source + ['corners' => $clean['corners'], 'cornersChosenBy' => $clean['chosenBy'], 'homography' => array_map(fn (float $v, int $i): float => round($v * $k[intdiv($i, 3)], 12), $clean['matrix'], array_keys($clean['matrix']))],
            'selfCheck' => null, 'elements' => $elements,
        ], $this->placed($elements, $lines, $layout));
    }

    /**
     * @param  list<array<string, mixed>>  $pages
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @param  list<array{fonts: list<string>}>  $infos
     * @return array<string, mixed>
     */
    public function document(array $pages, ?array $currency, string $id, string $title, array $infos): array
    {
        return $this->sealed([
            'schemaVersion' => 1, 'id' => $id, 'revision' => 1, 'title' => $title, 'language' => 'ar', 'direction' => 'rtl',
            'currency' => $currency, 'recalculation' => 'on', 'contentHash' => '', 'convertedContentHash' => '', 'fontSubstitutions' => [], 'pages' => $pages, 'formulas' => [],
        ], $infos);
    }

    /**
     * Fills in what depends on all pages together.
     *
     * @param  array<string, mixed>  $model
     * @param  list<array{fonts: list<string>}>  $infos
     * @return array<string, mixed>
     */
    public function sealed(array $model, array $infos): array
    {
        $text = '';
        $fonts = [];
        foreach ($model['pages'] as $page) {
            $used = null;
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    $used ??= $e['body']['style']['fontFamily'];
                    $text .= implode(' ', array_column($line['tokens'], 'text')).' ';
                }
            }
            foreach ($used === null ? [] : ($infos[$page['source']['pageIndex']]['fonts'] ?: ['unknown']) as $original) {
                if (! str_starts_with(strtolower(str_replace([' ', '-'], '', $original)), strtolower(str_replace(' ', '', $used)))) {
                    $fonts["$original|$used"] = ['original' => $original, 'used' => $used];
                }
            }
        }
        [$arabic, $latin] = self::letters($text);
        $hash = self::contentHash($model['pages']);

        return ['language' => $arabic && $latin > $arabic / 4 ? 'mixed' : ($arabic ? 'ar' : 'en'), 'direction' => $arabic * 2 >= $latin ? 'rtl' : 'ltr', 'contentHash' => $hash, 'convertedContentHash' => $hash, 'fontSubstitutions' => array_values($fonts)] + $model;
    }

    /** @return array{int, int} */
    private static function letters(string $text): array
    {
        return [(int) preg_match_all('/\p{Arabic}/u', $text), (int) preg_match_all('/[A-Za-z]/', $text)];
    }

    /**
     * @param  list<array<string, mixed>>  $elements
     * @param  array<string, array<string, mixed>>  $lines
     * @param  array<string, mixed>  $layout
     * @return array<string, array{element: string, line: int, px: list<float>, text: string}>
     */
    private function placed(array $elements, array $lines, array $layout): array
    {
        $where = [];
        foreach ($elements as $e) {
            foreach ($e['body']['lines'] ?? [] as $i => $line) {
                $where[$line['tokens'][0]['id'] ?? ''] = [$e['id'], $i];
            }
        }
        $out = [];
        foreach ($layout['segments'] as $s) {
            $tokens = $lines[$s['id']]['tokens'];
            if ($at = $where[$tokens[0]['id'] ?? '-'] ?? null) {
                $text = trim(implode('', array_map(fn (array $t): string => $t['text'].($t['spaceAfter'] ? ' ' : ''), $tokens)));
                $out[$s['id']] = ['element' => $at[0], 'line' => $at[1], 'px' => $s['inkPx'], 'text' => $text];
            }
        }

        return $out;
    }

    /** @param list<array<string, mixed>> $pages */
    public static function contentHash(array $pages): string
    {
        $visible = [];
        foreach ($pages as $page) {
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    $visible[] = array_map(fn (array $t): array => [$t['id'], $t['text']], $line['tokens']);
                }
                $visible[] = [$e['id'], $e['hidden'], $e['asset'] ?? null, ...(isset($e['checked']) ? [$e['checked']] : [])];
            }
        }

        return 'sha256:'.hash('sha256', json_encode($visible, JSON_THROW_ON_ERROR));
    }

    /**
     * @param  array<string, mixed>  $t
     * @param  array<string, list<array<string, mixed>>>  $inCells
     * @return list<array<string, mixed>>
     */
    private function table(array $t, int $index, array $inCells, string $direction, string $family, float $scale): array
    {
        [$xs, $ys] = [$t['xs'], $t['ys']];
        [$cols, $rows] = [count($xs) - 1, count($ys) - 1];
        $columnIds = $rowIds = [];
        for ($c = 0; $c < $cols; $c++) {
            $columnIds[$c] = $this->id('col');
        }
        for ($r = 0; $r < $rows; $r++) {
            $rowIds[$r] = $this->id('row');
        }
        $order = $direction === 'rtl' ? array_reverse(range(0, $cols - 1)) : range(0, $cols - 1);
        $headerFill = $t['cells'][0]['fill'];
        $box = ['x' => $xs[0], 'y' => $ys[0], 'w' => round($xs[$cols] - $xs[0], 3), 'h' => round($ys[$rows] - $ys[0], 3)];
        $table = $this->element('table', $box, null, 1) + [
            'direction' => $direction,
            'columns' => array_map(fn (int $c): array => ['id' => $columnIds[$c], 'widthMm' => round($xs[$c + 1] - $xs[$c], 3), 'role' => null], $order),
            'rows' => array_map(fn (int $r): array => ['id' => $rowIds[$r], 'heightMm' => round($ys[$r + 1] - $ys[$r], 3), 'kind' => $cols <= 2 ? 'summary' : ($r === 0 && $headerFill !== null ? 'header' : 'item')], range(0, $rows - 1)),
            'repeatHeader' => $headerFill !== null,
        ];
        $out = [$table];
        $sides = array_map(fn (int $c): string => $this->columnSide($c, $index, $rows, $xs, $inCells, $direction), range(0, $cols - 1));
        foreach ($t['cells'] as $cell) {
            [$r, $c] = [$cell['r'], $cell['c']];
            $box = ['x' => $xs[$c], 'y' => $ys[$r], 'w' => round($xs[$c + 1] - $xs[$c], 3), 'h' => round($ys[$r + 1] - $ys[$r], 3)];
            $ls = $inCells["$index-$r-$c"] ?? [];
            usort($ls, fn (array $a, array $b): int => $a['fit']['baseline'] <=> $b['fit']['baseline']);
            $style = ['fill' => $cell['fill'], 'borderTop' => $t['stroke'], 'borderRight' => $t['stroke'], 'borderBottom' => $t['stroke'], 'borderLeft' => $t['stroke']];
            if ($ls !== []) {
                $left = min(array_map(fn (array $l): float => $l['fit']['left'], $ls)) - $box['x'];
                $right = $box['x'] + $box['w'] - max(array_map(fn (array $l): float => $l['fit']['left'] + $l['fit']['width'], $ls));
                $style['paddingMm'] = [0, round(max(0, $right), 3), 0, round(max(0, $left), 3)];
            }
            $px = [$box['x'] * $scale, $box['y'] * $scale, $box['w'] * $scale, $box['h'] * $scale];
            $out[] = $this->element('cell', $box, $px, 1, $style) + [
                'tableId' => $table['id'], 'rowId' => $rowIds[$r], 'columnId' => $columnIds[$c], 'rowSpan' => 1, 'columnSpan' => 1,
                'body' => $this->body($ls, $box, $sides[$c], $family, $scale, $direction),
            ];
        }

        return $out;
    }

    /**
     * The edge that lines up best down a column is the one its text is anchored to.
     *
     * @param  list<float>  $xs
     * @param  array<string, list<array<string, mixed>>>  $inCells
     */
    private function columnSide(int $c, int $table, int $rows, array $xs, array $inCells, string $direction): string
    {
        $edges = ['left' => [], 'center' => [], 'right' => []];
        for ($r = 0; $r < $rows; $r++) {
            foreach ($inCells["$table-$r-$c"] ?? [] as $l) {
                $edges['left'][] = $l['fit']['left'];
                $edges['right'][] = $l['fit']['left'] + $l['fit']['width'];
                $edges['center'][] = $l['fit']['left'] + $l['fit']['width'] / 2;
            }
        }
        $natural = $direction === 'rtl' ? 'right' : 'left';
        if (count($edges['left']) < 2) {
            return $natural;
        }
        $spread = array_map(fn (array $v): float => max($v) - min($v), $edges);
        $best = array_search(min($spread), $spread, true);

        return $spread[$natural] <= $spread[$best] + .3 ? $natural : (string) $best;
    }

    /**
     * @param  list<array<string, mixed>>  $lines
     * @param  array{x: float, y: float, w: float, h: float}  $box
     * @return array<string, mixed>
     */
    private function body(array $lines, array $box, string $side, string $family, float $scale, string $fallback = 'rtl'): array
    {
        $f = $lines[0]['fit'] ?? ['weight' => 400, 'sizeMm' => 3.9];
        $direction = $lines[0]['direction'] ?? $fallback;
        $out = [];
        foreach ($lines as $l) {
            $tokens = array_map(function (array $t) use ($l, $scale): array {
                if ($pos = $l['fit']['tokens'][$t['id']] ?? null) {
                    [$x, $y, $w, $h] = [$pos[0] * $scale, $l['px'][1], $pos[1] * $scale, $l['px'][3]];
                    $t['evidence']['region'] = self::quad($x, $y, $w, $h);
                }

                return $t;
            }, $l['tokens']);
            $out[] = ['baselineMm' => round($l['fit']['baseline'] - $box['y'], 3), 'widthMm' => round($l['fit']['width'], 3), 'tokens' => $tokens] + (abs($l['fit']['spacing'] ?? 0) > .001 ? ['wordSpacingMm' => round($l['fit']['spacing'], 4)] : []);
        }

        return [
            'direction' => $direction,
            'align' => $side === 'center' ? 'center' : (($side === 'right') === ($direction === 'rtl') ? 'start' : 'end'),
            'verticalAlign' => 'middle',
            'style' => ['fontFamily' => $family, 'originalFont' => null, 'fontSizePt' => round($f['sizeMm'] * 72 / 25.4, 3), 'fontWeight' => $f['weight'], 'italic' => false, 'underline' => false, 'color' => $lines[0]['color'] ?? '#1a1a1a', 'letterSpacingPt' => 0],
            'lineHeightMm' => round(count($lines) > 1 && $lines[0]['fit'] ? (end($lines)['fit']['baseline'] - $lines[0]['fit']['baseline']) / (count($lines) - 1) : $f['sizeMm'] * 1.5, 3), 'lines' => $out,
            'fit' => ['mode' => 'auto', 'scale' => 1, 'extendMm' => ['left' => 0, 'right' => 0], 'overflow' => false],
        ];
    }

    /**
     * @param  array<string, mixed>  $segment
     * @param  array{text: ?string, role: ?string, alternatives: list<string>}  $read
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @return list<array<string, mixed>>
     */
    private function tokens(string $text, string $dir, array $segment, array $read, string $source, ?array $currency): array
    {
        $readings = array_column($segment['readings'], null, 'engine');
        $percentMirrored = preg_match('/[%٪]\d/u', implode(' ', array_column($readings, 'text'))) === 1;
        $text = preg_replace('/(?<!\S)([%٪])(\d+(?:[.,٫]\d+)?)(?!\S)/u', '$2$1', $text) ?? $text;
        $text = preg_replace('/(?<!\S)(\d+)\+(?!\S)/u', '+$1', $text) ?? $text;
        preg_match_all(self::COMPOUND, $text, $m);

        $out = [];
        $visual = array_map(fn (string $w): string => trim($w, ':،,;.'), $segment['visual']);
        $left = array_map(fn (array $r): array => Words::split($r['text']), $readings);
        foreach ($m[0] as $i => $piece) {
            $tail = '';
            if (mb_strlen($piece) > 1 && preg_match('/^(.*[^:،,;.])([:،,;.]+)$/u', $piece, $p)) {
                [$piece, $tail] = [$p[1], $p[2]];
            }
            [$kind, $value] = ValueParser::parse($piece, $currency);
            $direction = match (true) {
                $kind === 'percent' => $percentMirrored ? 'rtl' : 'ltr',
                Words::hasArabic($piece) => 'rtl',
                $kind === 'symbol', $kind === 'placeholder' => $dir,
                default => 'ltr',
            };
            $out[] = [
                'id' => $this->id('tk'), 'kind' => $kind, 'text' => $piece, 'spaceAfter' => $tail === '' && isset($m[0][$i + 1]), 'direction' => $direction,
                'language' => Words::hasArabic($piece) ? 'ar' : (Words::hasLatin($piece) && $kind === 'word' ? 'en' : 'none'),
                'value' => $value, 'role' => $value !== null || count($m[0]) === 1 ? $read['role'] : null,
                'evidence' => $this->evidence($piece, $kind, $value, $readings, $left, $read, $source), 'templateField' => null,
            ];
            if ($tail !== '') {
                // Engines often drop punctuation, which is noise. Two different marks are a real disagreement.
                $marks = array_values(array_unique(array_filter(array_map(fn (array $r): string => preg_match('/'.preg_quote($piece, '/').'([:،,;.]+)(?=\s|$)/u', $r['text'], $q) ? $q[1] : '', $readings), fn (string $q): bool => $q !== '' && $q !== $tail && ! ($q === ',' && $tail === '،'))));
                if ($marks !== [] && $tail !== ':') {
                    $tail = in_array(',', $marks, true) && $direction === 'rtl' ? '،' : $tail;
                }
                $evidence = ['region' => null, 'originalText' => $tail, 'confidence' => $marks ? .55 : 1, 'readings' => [], 'disagreement' => $marks !== [], 'alternatives' => $marks, 'review' => $marks ? 'doubtful' : 'ok'];
                // Inside Arabic, "Client: Blue" may run left to right as one phrase or be split by its colon.
                $here = array_search($piece, $visual, true);
                $after = array_search(trim($m[0][$i + 1] ?? '', ':،,;.'), $visual, true);
                $joined = $direction === 'ltr' && $here !== false && $after !== false && $here < $after;
                $out[] = ['id' => $this->id('tk'), 'kind' => 'symbol', 'text' => $tail, 'spaceAfter' => isset($m[0][$i + 1]), 'direction' => $joined ? 'ltr' : $dir, 'language' => 'none', 'value' => null, 'role' => null, 'evidence' => $evidence, 'templateField' => null];
            }
        }

        return $out;
    }

    /**
     * A word is trusted only when two independent engines read it the same way.
     *
     * @param  array<string, mixed>|null  $value
     * @param  array<string, array{engine: string, text: string, confidence: float}>  $readings
     * @param  array<string, list<string>>  $left  words of each engine not yet used, so a repeated word needs repeated evidence
     * @param  array{text: ?string, role: ?string, alternatives: list<string>, was?: string}  $read
     * @return array<string, mixed>
     */
    private function evidence(string $piece, string $kind, ?array $value, array $readings, array &$left, array $read, string $source): array
    {
        $want = array_map(Words::key(...), Words::split($piece));
        $seen = [];
        $sure = $source === 'vision' ? 1 : 0;
        $all = array_map(Words::key(...), Words::split($read['text'] ?? ''));
        $vision = $source === 'vision' && array_diff($want, $all) === [];
        $rows = $source === 'vision' ? [['source' => 'vision', 'text' => $vision ? $piece : null, 'confidence' => null]] : [];
        $alternatives = $read['alternatives'];
        foreach ($readings as $engine => $r) {
            $words = array_map(Words::key(...), $left[$engine]);
            $match = array_diff($want, $words) === [];
            if (! $match && $kind === 'date' && isset($readings['numerals'])) {
                // The general engines drop the slashes between ٠١٢٣ digits. All the digits in their order are still a second voice.
                $digits = fn (string $w): string => preg_replace('/\D/u', '', $w) ?? $w;
                $same = array_search($digits($want[0]), array_map($digits, $words), true);
                if ($same !== false) {
                    [$match, $words[$same]] = [true, $want[0]];
                }
            }
            foreach ($match ? $want : [] as $w) {
                unset($left[$engine][$at = array_search($w, $words, true)], $words[$at]);
            }
            $words = array_values($words);
            $seen[$engine] = $match;
            $sure = max($sure, $match ? $r['confidence'] : 0);
            $rows[] = ['source' => $engine === 'pdf_text' ? 'pdf_text' : 'ocr', 'text' => $match ? $piece : (count(Words::split($r['text'])) === 1 ? $words[0] ?? null : null), 'confidence' => $r['confidence']];
            if (! $match && count(Words::split($r['text'])) === 1 && isset($words[0]) && count($want) === 1 && $words[0] !== '') {
                $alternatives[] = $words[0];
            }
        }
        $printed = $seen['pdf_text'] ?? false;
        $votes = $printed ? ($source === 'vision' && ! $vision ? 1 : 2 + (int) $vision)
            : (int) ($seen['tesseract'] ?? false) + (int) (($seen['paddle'] ?? false) || ($seen['paddle_words'] ?? false)) + (int) ($seen['numerals'] ?? false) + (int) $vision;
        if (isset($read['was']) && array_diff($want, array_map(Words::key(...), Words::split($read['was']))) !== []) {
            $votes = min($votes, 1); // the self-check changed this word after the first reading
        }
        if (in_array($kind, self::STRICT, true) && $sure < self::SURE) {
            $votes = min($votes, 1);
        }
        $ambiguous = ($value['type'] ?? '') === 'date' && $value['iso'] === null;
        $review = $kind === 'placeholder' ? 'unreadable' : ($votes >= 2 && ! $ambiguous ? 'ok' : 'doubtful');

        return ['region' => null, 'originalText' => $piece, 'confidence' => $kind === 'placeholder' ? 0 : [.3, .55, .92, .99][min($votes, 3)], 'readings' => $rows, 'disagreement' => $votes < 2, 'alternatives' => array_values(array_unique($alternatives)), 'review' => $review];
    }

    /**
     * @param  array{x: float, y: float, w: float, h: float}  $box
     * @param  list<float>|null  $px
     * @param  array<string, mixed>  $style
     * @return array<string, mixed>
     */
    private function element(string $type, array $box, ?array $px, int $z, array $style = []): array
    {
        return [
            'id' => $this->id('el'), 'type' => $type, 'box' => $box, 'originalBox' => $box, 'rotationDeg' => 0, 'z' => $z, 'locked' => false, 'hidden' => false,
            'style' => $style + ['fill' => null, 'opacity' => 1, 'borderTop' => null, 'borderRight' => null, 'borderBottom' => null, 'borderLeft' => null, 'radiusMm' => 0, 'paddingMm' => [0, 0, 0, 0]],
            'role' => null,
            'evidence' => ['region' => $px ? self::quad(...$px) : null, 'originalText' => null, 'confidence' => 1, 'readings' => [], 'disagreement' => false, 'alternatives' => [], 'review' => 'ok'],
        ];
    }

    /** @return list<array{float, float}> */
    private static function quad(float $x, float $y, float $w, float $h): array
    {
        [$x, $y, $r, $b] = [round($x, 1), round($y, 1), round($x + $w, 1), round($y + $h, 1)];

        return [[$x, $y], [$r, $y], [$r, $b], [$x, $b]];
    }

    private function id(string $prefix): string
    {
        return $prefix.'_'.$this->scope.(++$this->next);
    }
}
