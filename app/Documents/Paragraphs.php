<?php

namespace App\Documents;

/** Joins the printed lines of a paragraph, so an edited word can move to the next line the way it would in a text editor. */
final class Paragraphs
{
    private const MIN_WORDS = 5;

    /**
     * @param  list<array<string, mixed>>  $lines  each with its fit (left, width, baseline, sizeMm, weight, tokens)
     * @return list<non-empty-list<array<string, mixed>>> in reading order from top to bottom
     */
    public static function group(array $lines): array
    {
        usort($lines, fn (array $a, array $b): int => [$a['fit']['baseline'], $a['ink']['x']] <=> [$b['fit']['baseline'], $b['ink']['x']]);
        $groups = [];
        foreach ($lines as $line) {
            $home = null;
            foreach ($groups as $i => $group) {
                if (self::follows($group, $line)) {
                    $home = $i;
                }
            }
            $home === null ? $groups[] = [$line] : $groups[$home][] = $line;
        }

        return $groups;
    }

    /** @param non-empty-list<array<string, mixed>> $group */
    private static function follows(array $group, array $line): bool
    {
        $last = end($group);
        [$a, $b] = [$last['fit'], $line['fit']];
        $size = $a['sizeMm'];
        $pitch = $b['baseline'] - $a['baseline'];
        if ($last['direction'] !== $line['direction'] || $a['weight'] !== $b['weight'] || abs($b['sizeMm'] / $size - 1) > .03 || $pitch < 1.05 * $size || $pitch > 2.3 * $size || self::apart($last['color'], $line['color']) > 24) {
            return false;
        }
        if (count($group) > 1 && abs($pitch / ($a['baseline'] - prev($group)['fit']['baseline']) - 1) > .08) {
            return false;
        }
        if (count($last['tokens']) < self::MIN_WORDS || abs(self::start($last) - self::start($line)) > 1.2) {
            return false;
        }
        // A line that ends early although the next word would have fitted was ended on purpose.
        $width = max(array_map(fn (array $l): float => $l['fit']['width'], [...$group, $line]));
        $first = array_values($b['tokens'])[0][1] ?? 0;

        return $width - .5 < $a['width'] + .2 * $size + $first;
    }

    /** @param array<string, mixed> $line */
    private static function start(array $line): float
    {
        return $line['direction'] === 'rtl' ? $line['fit']['left'] + $line['fit']['width'] : $line['fit']['left'];
    }

    private static function apart(string $a, string $b): int
    {
        return max(array_map(fn (int $i): int => abs(hexdec(substr($a, $i, 2)) - hexdec(substr($b, $i, 2))), [1, 3, 5]));
    }
}
