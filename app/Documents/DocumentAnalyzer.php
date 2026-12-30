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

    /**
     * Looks for differences a measurement cannot see, such as wrong or missing text.
     *
     * @param  array<string, string>  $lines  text of each region in the rebuilt page
     */
    public function compare(string $original, string $rendered, array $lines): Comparison;

    /**
     * Looks for spelling mistakes and names written in two ways. Arithmetic is never asked for.
     *
     * @param  array<string, string>  $lines  text by line id
     */
    public function proofread(array $lines): Proofreading;

    /**
     * Turns a sentence into operations on the document. Amounts that follow from others are never asked for.
     *
     * @param  list<string>  $lines  the document's text with the id of every item
     */
    public function interpret(string $sentence, array $lines, string $today): Command;
}
