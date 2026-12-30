<?php

namespace App\Http\Requests;

class StoreTemplateRequest extends ModelRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:120'],
            'document_id' => ['required', 'integer', 'exists:documents,id'],
            'items' => ['nullable', 'string', 'max:32'],
            'next_number' => ['nullable', 'string', 'max:64'],
            'fields' => ['present', 'array', 'list', 'max:60'],
            'fields.*.key' => ['required', 'string', 'max:40', 'distinct', 'regex:/^[a-z0-9_]+$/'],
            'fields.*.kind' => ['required', 'string', 'max:40'],
            'fields.*.label' => ['required', 'string', 'max:80'],
            'fields.*.start' => ['required', 'in:text,none,today,next'],
            'fields.*.value' => ['nullable', 'string', 'max:300'],
        ];
    }
}
