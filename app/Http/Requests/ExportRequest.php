<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class ExportRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return ['format' => ['required', 'in:pdf,png,jpg,html'], 'dpi' => ['integer', 'in:150,300,600'], 'page' => ['integer', 'min:1']];
    }
}
