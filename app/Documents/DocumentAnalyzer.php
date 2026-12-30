<?php

namespace App\Documents;

/**
 * Reads a page whose text regions were already located. Implementations answer by region id and
 * never supply coordinates, because vision coordinates are too approximate for exact placement.
 */
interface DocumentAnalyzer
{
    /** Stored with the document, so a file read by one analyzer is not mistaken for the other's result. */
    public function name(): string;

    /**
     * @param  array<string, mixed>  $layout  output of worker/analyze.py
     * @param  string  $dir  folder that holds page.png and the numbered crop sheets
     */
    public function analyze(array $layout, string $dir): Analysis;
}
