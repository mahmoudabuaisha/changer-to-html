<?php

namespace App\Documents;

use App\Models\Document;

/**
 * Turns a sentence into operations. The browser runs them on the model and shows a preview, so an
 * answer from Claude is never applied by itself, and one that names something unknown is refused.
 */
final class Commander
{
    public function __construct(private readonly DocumentAnalyzer $analyzer) {}

    /** @return array{status: string, message: string, operations: list<array<string, mixed>>} */
    public function understand(Document $doc, string $text, string $today): array
    {
        [$lines, $tokens, $rows, $tables] = $this->outline(json_decode($doc->model, true));
        $command = $this->analyzer->interpret($text, $lines, $today);
        $doc->charge($command->inputTokens, $command->outputTokens);

        $out = [];
        foreach ($command->status === 'operations' ? $command->operations : [] as $o) {
            $ids = $o['tokens'];
            $known = array_diff($ids, $tokens) === [];
            $out[] = match (true) {
                $o['op'] === 'write' && $known && $ids !== [] && filled($o['text']) => ['op' => 'phrase', 'tokens' => $ids, 'text' => $o['text']],
                $o['op'] === 'number' && $known && count($ids) === 1 && filled($o['value']) => ['op' => 'number', 'token' => $ids[0], 'value' => $o['value']],
                $o['op'] === 'date' && $known && count($ids) === 1 && filled($o['value']) => ['op' => 'date', 'token' => $ids[0], 'iso' => $o['value']],
                $o['op'] === 'multiply' && $known && $ids !== [] && filled($o['value']) => ['op' => 'multiply', 'tokens' => $ids, 'factor' => $o['value']],
                $o['op'] === 'discount_percent' && filled($o['value']) => ['op' => 'discount', 'percent' => $o['value']],
                $o['op'] === 'discount_amount' && filled($o['value']) => ['op' => 'discount', 'amount' => $o['value']],
                $o['op'] === 'remove_discount' => ['op' => 'remove_discount'],
                $o['op'] === 'tax_rate' && filled($o['value']) => ['op' => 'tax_rate', 'percent' => $o['value']],
                $o['op'] === 'delete_row' && in_array($o['target'], $rows, true) => ['op' => 'delete_row', 'row' => $o['target']],
                $o['op'] === 'add_row' && in_array($o['target'], $tables, true) && filled($o['text']) => ['op' => 'add_row', 'table' => $o['target'], 'description' => $o['text'], 'qty' => (string) $o['quantity'], 'price' => (string) $o['price']],
                // The browser asks how, whatever the sentence said.
                $o['op'] === 'currency' && filled($o['value']) => ['op' => 'currency', 'to' => $o['value']],
                default => throw new PipelineException('command_unclear'),
            };
        }
        if ($command->status === 'operations' && $out === []) {
            throw new PipelineException('command_unclear');
        }

        return ['status' => $command->status, 'message' => mb_substr($command->message, 0, 300), 'operations' => $out];
    }

    /**
     * @param  array<string, mixed>  $model
     * @return array{list<string>, list<string>, list<string>, list<string>} lines with ids, then the token, row and table ids
     */
    private function outline(array $model): array
    {
        $lines = $tokens = $rows = $tables = [];
        foreach ($model['pages'] as $n => $page) {
            $columns = [];
            foreach ($page['elements'] as $e) {
                if ($e['type'] === 'table') {
                    $tables[] = $e['id'];
                    array_push($rows, ...array_column($e['rows'], 'id'));
                    $columns += array_column($e['columns'], 'role', 'id');
                }
            }
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    $place = $e['type'] === 'cell' ? "table={$e['tableId']} row={$e['rowId']} column=".($columns[$e['columnId']] ?? '?').' ' : '';
                    $lines[] = 'page='.($n + 1)." $place".implode(' ', array_map(fn (array $t): string => "[{$t['id']}] ".$t['text'], $line['tokens']));
                    array_push($tokens, ...array_column($line['tokens'], 'id'));
                }
            }
        }

        return [$lines, $tokens, $rows, $tables];
    }
}
