<?php

namespace App\Documents;

/** The stored images a list of pages refers to: pictures, marks and the artwork behind a layered page. */
final class Assets
{
    /**
     * @param  list<array<string, mixed>>  $pages
     * @return list<string>
     */
    public static function of(array $pages): array
    {
        $out = [];
        foreach ($pages as $page) {
            array_push($out, $page['background']['asset'] ?? null, ...array_column($page['elements'], 'asset'));
        }

        return array_values(array_unique(array_filter($out)));
    }
}
