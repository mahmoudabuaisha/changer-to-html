<?php

namespace App\Documents;

use App\Models\Document;

/** What the user changed, from the log that is written with every save. */
final class ChangeLog
{
    /**
     * One entry per word: what it said first, what it says now, and when that was last changed. A word
     * that was changed back is not a change.
     *
     * @return array{changes: list<array{old: ?string, new: ?string, at: string, page: ?int, where: string}>, edits: int}
     */
    public static function of(Document $doc): array
    {
        [$places, $texts] = self::places(json_decode($doc->model, true));
        $all = [];
        $edits = 0;
        foreach ($doc->changes()->orderBy('id')->lazy() as $c) {
            $edits++;
            $all[$c->token_id] = ['old' => array_key_exists($c->token_id, $all) ? $all[$c->token_id]['old'] : $c->old_value, 'new' => $c->new_value, 'at' => $c->created_at->toIso8601String()];
        }
        // Edits that a new reading of the page replaced are in the log, but no longer in the document.
        $net = array_filter($all, fn (array $c, string|int $id): bool => $c['old'] !== $c['new'] && $c['new'] === ($texts[$id] ?? null), ARRAY_FILTER_USE_BOTH);
        // Words still on the page come in reading order, removed ones after them.
        $order = array_flip(array_keys($places));
        uksort($net, fn (string $a, string $b): int => ($order[$a] ?? PHP_INT_MAX) <=> ($order[$b] ?? PHP_INT_MAX));

        return ['changes' => array_map(fn (string $id): array => $net[$id] + ($places[$id] ?? ['page' => null, 'where' => '']), array_map(strval(...), array_keys($net))), 'edits' => $edits];
    }

    /**
     * @param  array<string, mixed>  $model
     * @return array{array<string, array{page: int, where: string}>, array<string, string>} where each word stands, and what it says
     */
    private static function places(array $model): array
    {
        $out = [];
        $texts = [];
        foreach ($model['pages'] as $i => $page) {
            $rows = [];
            // Cells are stored from left to right. An Arabic row is read from the right.
            $column = [];
            foreach ($page['elements'] as $e) {
                $column += $e['type'] === 'table' ? array_flip(array_column($e['columns'], 'id')) : [];
            }
            $elements = $page['elements'];
            $places = array_keys(array_filter($elements, fn (array $e): bool => $e['type'] === 'cell'));
            $cells = array_map(fn (int $i): array => $elements[$i], $places);
            $row = array_flip(array_values(array_unique(array_column($cells, 'rowId'))));
            usort($cells, fn (array $a, array $b): int => [$row[$a['rowId']], $column[$a['columnId']] ?? 0] <=> [$row[$b['rowId']], $column[$b['columnId']] ?? 0]);
            foreach (array_replace($elements, array_combine($places, $cells)) as $e) {
                $key = $e['type'] === 'cell' ? $e['rowId'] : $e['id'];
                foreach ($e['body']['lines'] ?? [] as $n => $line) {
                    $k = $e['type'] === 'cell' ? $key : "$key/$n";
                    $rows[$k] ??= ['text' => '', 'ids' => []];
                    $rows[$k]['text'] = trim($rows[$k]['text'].' '.implode(' ', array_column($line['tokens'], 'text')));
                    array_push($rows[$k]['ids'], ...array_column($line['tokens'], 'id'));
                    $texts += array_column($line['tokens'], 'text', 'id');
                }
            }
            foreach ($rows as $row) {
                foreach ($row['ids'] as $id) {
                    $out[$id] = ['page' => $i + 1, 'where' => $row['text']];
                }
            }
        }

        return [$out, $texts];
    }
}
