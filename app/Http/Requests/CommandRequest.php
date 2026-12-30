<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class CommandRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return ['text' => ['required', 'string', 'max:500'], 'today' => ['required', 'date_format:Y-m-d'], 'revision' => ['required', 'integer']];
    }
}
