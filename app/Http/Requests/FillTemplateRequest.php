<?php

namespace App\Http\Requests;

class FillTemplateRequest extends ModelRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return ['title' => ['required', 'string', 'max:120'], 'number' => ['nullable', 'string', 'max:64']];
    }
}
