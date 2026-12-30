<?php

namespace App\Documents;

/** A page of the model, plus where each measured text region ended up in it. */
final class BuiltPage
{
    /**
     * @param  array<string, mixed>  $page
     * @param  array<string, array{element: string, line: int, px: list<float>, text: string}>  $segments  keyed by region id
     */
    public function __construct(public array $page, public array $segments) {}
}
