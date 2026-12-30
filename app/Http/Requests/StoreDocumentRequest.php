<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class StoreDocumentRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        // mimetypes reads the file's content; the name and extension are ignored.
        return ['file' => ['required', 'file', 'mimetypes:image/png,image/jpeg,image/webp', 'max:'.config('documents.max_upload_kb')]];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['file.mimetypes' => 'unsupported_file', 'file.max' => 'file_too_large', 'file.uploaded' => 'file_too_large', 'file.required' => 'unsupported_file'];
    }
}
