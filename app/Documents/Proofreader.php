<?php

namespace App\Documents;

use App\Models\Document;

/** Turns remarks about words into notes tied to tokens. A remark about a word that is not there is dropped. */
final class Proofreader
{
    public function __construct(private readonly DocumentAnalyzer $analyzer) {}

    /**
     * @param  array<string, mixed>  $model
     * @return list<array{tokenId: string, text: string, suggestion: ?string, note: string, kind: string}>
     */
    public function notes(Document $doc, array $model): array
    {
        $tokens = $lines = [];
        foreach ($model['pages'] as $page) {
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    if (array_filter($line['tokens'], fn (array $t): bool => $t['kind'] === 'word') !== []) {
                        $id = 'l'.(count($lines) + 1);
                        $tokens[$id] = $line['tokens'];
                        $lines[$id] = implode(' ', array_column($line['tokens'], 'text'));
                    }
                }
            }
        }
        if ($lines === []) {
            return [];
        }
        $result = $this->analyzer->proofread($lines);
        $doc->charge($result->inputTokens, $result->outputTokens);

        $notes = [];
        foreach ($result->notes as $n) {
            foreach ($tokens[$n['line']] ?? [] as $t) {
                $suggestion = $n['suggestion'] === null ? null : trim($n['suggestion']);
                if ($t['kind'] !== 'word' || $t['text'] !== $n['word'] || $suggestion === $t['text'] || isset($notes[$t['id']])) {
                    continue;
                }
                $notes[$t['id']] = ['tokenId' => $t['id'], 'text' => $t['text'], 'suggestion' => $suggestion === '' ? null : $suggestion, 'note' => mb_substr($n['note'], 0, 300), 'kind' => $n['kind']];
                break;
            }
        }

        return array_values($notes);
    }
}
