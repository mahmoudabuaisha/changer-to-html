<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class ModeRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return ['revision' => ['required', 'integer'], 'mode' => ['required', 'in:clean,layered']];
    }
}
