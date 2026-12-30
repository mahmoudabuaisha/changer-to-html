<?php

namespace App\Http\Requests;

use App\Documents\ModelValidator;
use Illuminate\Foundation\Http\FormRequest;

/** A request that carries a document model under "model". It is checked against the schema. */
abstract class ModelRequest extends FormRequest
{
    public function after(ModelValidator $models): array
    {
        return [function ($v) use ($models): void {
            // Read from the raw body: Laravel trims strings and turns empty ones into null.
            $raw = json_decode($this->getContent());
            if (! is_object($raw?->model ?? null) || ! $models->isValid((string) json_encode($raw->model))) {
                $v->errors()->add('model', 'invalid_model');
            }
        }];
    }

    /** @return array<string, mixed> */
    public function document(): array
    {
        return json_decode($this->getContent(), true)['model'];
    }
}
