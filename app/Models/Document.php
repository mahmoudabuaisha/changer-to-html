<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Document extends Model
{
    protected $fillable = ['title', 'file_hash', 'extension', 'analyzer', 'status', 'step', 'error', 'revision', 'model', 'input_tokens', 'output_tokens', 'cost_micro_usd'];

    protected $attributes = ['status' => 'queued', 'revision' => 0, 'cost_micro_usd' => 0];

    /** @return HasMany<DocumentChange, $this> */
    public function changes(): HasMany
    {
        return $this->hasMany(DocumentChange::class);
    }

    public function dir(string $file = ''): string
    {
        return storage_path("app/private/documents/{$this->id}".($file === '' ? '' : "/$file"));
    }

    public function originalPath(): string
    {
        return $this->dir("original.{$this->extension}");
    }
}
