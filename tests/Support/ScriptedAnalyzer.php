<?php

namespace Tests\Support;

use App\Documents\Analysis;
use App\Documents\Command;
use App\Documents\Comparison;
use App\Documents\DocumentAnalyzer;
use App\Documents\LocalAnalyzer;
use App\Documents\PipelineException;
use App\Documents\Proofreading;

/** Reads locally, but fails or reports differences on command, as a remote service might. */
final class ScriptedAnalyzer implements DocumentAnalyzer
{
    public int $reads = 0;

    public int $comparisons = 0;

    public ?int $failOn = null;

    /** @var (callable(array<string, string>, int): list<array{line: ?string, note: string, corrected: ?string}>)|null */
    public $differences = null;

    public function name(): string
    {
        return 'local';
    }

    public function analyze(array $layout, string $dir): Analysis
    {
        if (++$this->reads === $this->failOn) {
            throw new PipelineException('api_busy');
        }

        return (new LocalAnalyzer)->analyze($layout, $dir);
    }

    public function proofread(array $lines): Proofreading
    {
        return new Proofreading;
    }

    public function compare(string $original, string $rendered, array $lines): Comparison
    {
        $this->comparisons++;

        return new Comparison($this->differences ? ($this->differences)($lines, $this->comparisons) : []);
    }

    public function interpret(string $sentence, array $lines, string $today): Command
    {
        return (new LocalAnalyzer)->interpret($sentence, $lines, $today);
    }
}
