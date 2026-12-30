<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class StoreDocumentRequest extends FormRequest
{
    public const TYPES = ['application/pdf' => 'pdf', 'image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp', 'image/heic' => 'heic', 'image/heif' => 'heic'];

    /** @return array<string, mixed> */
    public function rules(): array
    {
        // mimetypes reads the file's content; the name and extension are ignored.
        return ['file' => ['required', 'file', 'mimetypes:'.implode(',', array_keys(self::TYPES)), 'max:'.config('documents.max_upload_kb')]];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['file.mimetypes' => 'unsupported_file', 'file.max' => 'file_too_large', 'file.uploaded' => 'file_too_large', 'file.required' => 'unsupported_file'];
    }
}
