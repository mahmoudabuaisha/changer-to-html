<?php

namespace App\Documents;

/** What Claude made of a sentence: operations to preview, a question, or a reason it cannot be done. */
final class Command
{
    /** @param list<array<string, mixed>> $operations */
    public function __construct(
        public readonly string $status, // operations | question | impossible
        public readonly string $message,
        public readonly array $operations,
        public readonly int $inputTokens = 0,
        public readonly int $outputTokens = 0,
    ) {}
}
