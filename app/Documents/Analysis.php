<?php

namespace App\Documents;

final readonly class Analysis
{
    /**
     * @param  array<string, array{text: ?string, role: ?string, alternatives: list<string>, was?: string}>  $lines  keyed by region id; text null means unreadable
     */
    public function __construct(
        public array $lines,
        public string $source,
        public string $documentKind = 'invoice',
        public ?string $currency = null,
        public int $inputTokens = 0,
        public int $outputTokens = 0,
    ) {}

    /**
     * Replaces the text of some regions. The earlier reading stays as an alternative, and "was" makes
     * the changed words doubtful.
     *
     * @param  array<string, string>  $texts
     */
    public function corrected(array $texts): self
    {
        $lines = $this->lines;
        foreach ($texts as $id => $text) {
            $was = $lines[$id]['text'] ?? '';
            $lines[$id] = ['text' => $text, 'was' => $was, 'alternatives' => array_values(array_filter([...$lines[$id]['alternatives'], $was]))] + $lines[$id];
        }

        return new self($lines, $this->source, $this->documentKind, $this->currency, $this->inputTokens, $this->outputTokens);
    }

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
