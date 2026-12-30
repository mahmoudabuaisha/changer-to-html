<?php

namespace App\Documents;

/**
 * Renders the rebuilt page, measures it against the original, corrects what it can and repeats.
 * Position and size are measured in code. Claude, when available, compares the two images for
 * wrong text and missing items; its text corrections are always marked for review.
 */
final class SelfCheck
{
    private const ROUNDS = 3;

    public function __construct(private readonly Toolbox $tools, private readonly DocumentAnalyzer $analyzer) {}

    /**
     * @param  callable(Analysis): BuiltPage  $make
     * @param  array<string, mixed>  $layout
     * @return array{BuiltPage, int, int} the best round, input tokens, output tokens
     */
    public function run(BuiltPage $built, Analysis $analysis, callable $make, string $dir, array $layout): array
    {
        $scale = $layout['page']['widthPx'] / $layout['page']['widthMm'];
        // A verified text layer is exact, so nothing may correct it.
        $printed = array_column(array_filter($layout['segments'], fn (array $s): bool => $s['readings'][0]['engine'] === 'pdf_text'), 'id', 'id');
        $best = null;
        $in = $out = 0;
        $ask = true;
        for ($round = 1; $round <= self::ROUNDS; $round++) {
            $measured = $this->measure($built, $dir, $scale);
            $notes = [];
            $fixes = [];
            if ($ask) {
                $c = $this->analyzer->compare("$dir/page.png", "$dir/render.png", array_map(fn (array $s): string => $s['text'], $built->segments));
                [$in, $out] = [$in + $c->inputTokens, $out + $c->outputTokens];
                foreach ($c->differences as $d) {
                    $id = $built->segments[$d['line'] ?? '']['element'] ?? null;
                    $notes[] = ['text' => $d['note'], 'elementId' => $id];
                    if ($id !== null && ! isset($printed[$d['line']]) && $d['corrected'] !== null && $d['corrected'] !== $built->segments[$d['line']]['text']) {
                        $fixes[$d['line']] = $d['corrected'];
                    }
                }
            }
            $quality = $measured['score'] - .05 * $measured['offset'] - .02 * count($fixes);
            if ($best === null || $quality > $best['quality'] + 1e-6) {
                $best = ['quality' => $quality, 'round' => $round, 'built' => $built, 'score' => $measured['score'], 'remaining' => [...$measured['remaining'], ...$notes]];
            } elseif ($fixes === []) {
                break; // the last correction did not help, so the earlier round stays
            }
            if ($round === self::ROUNDS) {
                break;
            }
            if ($fixes !== []) {
                $analysis = $analysis->corrected($fixes);
                $built = $make($analysis);
            } else {
                $next = $this->adjust($built, $measured['lines'], $scale);
                if ($next === null) {
                    break;
                }
                $built = $next;
                $ask = false; // only positions changed, so the text needs no second look
            }
        }
        $kept = $best['built'];
        $kept->page['selfCheck'] = ['rounds' => min($round, self::ROUNDS), 'bestRound' => $best['round'], 'score' => round($best['score'], 4), 'remaining' => $best['remaining']];

        return [$kept, $in, $out];
    }

    /** @return array{score: float, offset: float, lines: array<string, array{dx: float, dy: float, rw: float}>, remaining: list<array{text: string, elementId: ?string}>} */
    private function measure(BuiltPage $built, string $dir, float $scale): array
    {
        $assets = [];
        foreach (Assets::of([$built->page]) as $hash) {
            $assets[$hash] = $dir.'/'.substr($hash, 7).'.png';
        }
        $doc = ['title' => '', 'language' => 'ar', 'direction' => $built->page['direction'], 'pages' => [$built->page]];
        $this->tools->node('export.mjs', ['document' => $doc, 'assets' => (object) $assets, 'format' => 'png', 'out' => "$dir/render.png", 'dpi' => $scale * 25.4]);
        file_put_contents("$dir/regions.json", json_encode(array_map(fn (array $s): array => $s['px'], $built->segments)));
        $m = json_decode($this->tools->python('compare.py', ["$dir/page.png", "$dir/render.png", "$dir/regions.json", (string) $scale]), true, 32, JSON_THROW_ON_ERROR);

        $remaining = [];
        $offsets = [];
        foreach ($m['lines'] as $id => $l) {
            $offsets[] = $off = max(abs($l['dx']), abs($l['dy']));
            if ($off > .5) {
                $remaining[] = ['text' => 'position '.number_format($off, 1), 'elementId' => $built->segments[$id]['element']];
            }
        }
        foreach (['missing', 'extra'] as $kind) {
            foreach ($m[$kind] as $box) {
                $remaining[] = ['text' => "$kind ".implode(' ', $box), 'elementId' => null];
            }
        }
        sort($offsets);

        return ['score' => $m['score'], 'offset' => $offsets === [] ? 0 : $offsets[(int) floor(.9 * (count($offsets) - 1))], 'lines' => $m['lines'], 'remaining' => $remaining];
    }

    /** @param array<string, array{dx: float, dy: float, rw: float}> $lines */
    private function adjust(BuiltPage $built, array $lines, float $scale): ?BuiltPage
    {
        $at = array_flip(array_column($built->page['elements'], 'id'));
        $perElement = array_count_values(array_column($built->segments, 'element'));
        $page = $built->page;
        $changed = false;
        foreach ($lines as $id => $l) {
            $s = $built->segments[$id];
            $e = &$page['elements'][$at[$s['element']]];
            if (max(abs($l['dx']), abs($l['dy'])) > 4) {
                continue; // the wrong ink was measured, or the text itself differs
            }
            $wide = $s['px'][2] / $scale > 10;
            $line = &$e['body']['lines'][$s['line']];
            $spaces = count(array_filter($line['tokens'], fn (array $t): bool => $t['spaceAfter']));
            if (isset($line['wordSpacingMm']) && $spaces > 0) {
                // A stretched line has its letters at the size of the paragraph; only the spaces give.
                $give = $s['px'][2] / $scale * (1 - $l['rw']) / $spaces;
                if (abs($l['rw'] - 1) > .002 && abs($l['rw'] - 1) < .12) {
                    $line['wordSpacingMm'] = round($line['wordSpacingMm'] + $give, 4);
                    $changed = true;
                }
            } elseif ($perElement[$s['element']] === 1 && $wide && abs($l['rw'] - 1) > .012 && abs($l['rw'] - 1) < .12) {
                $e['body']['style']['fontSizePt'] = round($e['body']['style']['fontSizePt'] / $l['rw'], 3);
                if ($e['type'] === 'text') {
                    $w = $e['box']['w'] / $l['rw'];
                    $e['box']['x'] = round($e['box']['x'] + ($e['box']['w'] - $w) / 2, 3);
                    $e['box']['w'] = round($w, 3);
                }
                $changed = true;
            }
            if (abs($l['dy']) > .1) {
                $e['body']['lines'][$s['line']]['baselineMm'] = round($e['body']['lines'][$s['line']]['baselineMm'] - $l['dy'], 3);
                $changed = true;
            }
            if (abs($l['dx']) > .1 && $perElement[$s['element']] === 1) {
                if ($e['type'] === 'text') {
                    $e['box']['x'] = round($e['box']['x'] - $l['dx'], 3);
                } else {
                    [$top, $right, $bottom, $left] = $e['style']['paddingMm'];
                    $e['style']['paddingMm'] = [$top, round(max(0, $right + $l['dx']), 3), $bottom, round(max(0, $left - $l['dx']), 3)];
                }
                $changed = true;
            }
            $e['originalBox'] = $e['box'];
            unset($e, $line);
        }

        return $changed ? new BuiltPage($page, $built->segments) : null;
    }
}
