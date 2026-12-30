<?php

namespace App\Http\Requests;

use Closure;
use Illuminate\Foundation\Http\FormRequest;

class CornersRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'revision' => ['required', 'integer'],
            'corners' => ['required', 'array', 'list', 'size:4', fn (string $a, mixed $v, Closure $fail) => $this->isSheet($v) ?: $fail('bad_corners')],
            'corners.*' => ['array', 'list', 'size:2'],
            'corners.*.*' => ['numeric', 'between:-500,6000'],
        ];
    }

    /** The four points must go around a sheet in order, without crossing or folding inwards. */
    private function isSheet(mixed $q): bool
    {
        if (! is_array($q) || count($q) !== 4 || count(array_filter($q, fn ($p): bool => is_array($p) && count($p) === 2 && is_numeric($p[0] ?? null) && is_numeric($p[1] ?? null))) !== 4) {
            return false;
        }
        for ($i = 0; $i < 4; $i++) {
            [$a, $b, $c] = [$q[$i], $q[($i + 1) % 4], $q[($i + 2) % 4]];
            if (($b[0] - $a[0]) * ($c[1] - $b[1]) - ($b[1] - $a[1]) * ($c[0] - $b[0]) < 10000) {
                return false;
            }
        }

        return true;
    }
}
