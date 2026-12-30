<?php

namespace App\Documents;

final readonly class Proofreading
{
    /** @param list<array{line: string, word: string, suggestion: ?string, note: string, kind: string}> $notes */
    public function __construct(public array $notes = [], public int $inputTokens = 0, public int $outputTokens = 0) {}
}
