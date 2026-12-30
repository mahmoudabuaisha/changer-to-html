<?php

namespace App\Documents;

final readonly class Comparison
{
    /** @param list<array{line: ?string, note: string, corrected: ?string}> $differences */
    public function __construct(public array $differences = [], public int $inputTokens = 0, public int $outputTokens = 0) {}
}
