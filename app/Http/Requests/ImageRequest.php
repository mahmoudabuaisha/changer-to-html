<?php

namespace App\Http\Requests;

/** A picture that takes the place of another one in the document. Like an upload, but never a PDF. */
class ImageRequest extends StoreDocumentRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        $types = array_diff(array_keys(self::TYPES), ['application/pdf']);

        return ['file' => ['required', 'file', 'mimetypes:'.implode(',', $types), 'max:'.config('documents.max_upload_kb')]];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['file.mimetypes' => 'unsupported_picture', 'file.required' => 'unsupported_picture'] + parent::messages();
    }
}
