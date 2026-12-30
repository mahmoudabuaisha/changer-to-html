<?php

namespace App\Documents;

final readonly class Analysis
{
    /**
     * @param  array<string, array{text: ?string, role: ?string, alternatives: list<string>}>  $lines  keyed by region id; text null means unreadable
     */
    public function __construct(
        public array $lines,
        public string $source,
        public string $documentKind = 'invoice',
        public ?string $currency = null,
        public int $inputTokens = 0,
        public int $outputTokens = 0,
    ) {}

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return get_object_vars($this);
    }

    /** @param array<string, mixed> $a */
    public static function fromArray(array $a): self
    {
        return new self(...$a);
    }
}
