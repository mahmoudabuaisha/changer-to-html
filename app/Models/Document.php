<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Facades\File;

class Document extends Model
{
    protected $fillable = ['title', 'file_hash', 'extension', 'analyzer', 'status', 'step', 'error', 'revision', 'model', 'input_tokens', 'output_tokens', 'cost_micro_usd', 'page', 'page_count', 'template_id', 'from_template'];

    protected $casts = ['from_template' => 'boolean'];

    protected $attributes = ['status' => 'queued', 'revision' => 0, 'cost_micro_usd' => 0, 'input_tokens' => 0, 'output_tokens' => 0, 'page' => 0, 'page_count' => 0, 'from_template' => false];

    /** @return HasMany<DocumentChange, $this> */
    public function changes(): HasMany
    {
        return $this->hasMany(DocumentChange::class);
    }

    /** @return HasMany<DocumentVersion, $this> */
    public function versions(): HasMany
    {
        return $this->hasMany(DocumentVersion::class);
    }

    public function charge(int $in, int $out): void
    {
        if ($in + $out > 0) {
            $c = config('documents.claude');
            // Pages are read side by side, so the database does the adding.
            static::whereKey($this->id)->incrementEach(['input_tokens' => $in, 'output_tokens' => $out, 'cost_micro_usd' => (int) round($in * $c['input_price'] + $out * $c['output_price'])]);
            $this->refresh();
        }
    }

    public function dir(string $file = ''): string
    {
        return storage_path("app/private/documents/{$this->id}".($file === '' ? '' : "/$file"));
    }

    /** Raw and cleaned images of one page, with the result of each step. Pages count from 1. */
    public function pageDir(int $n): string
    {
        return $this->dir("pages/$n");
    }

    /** Where a page is converted again before it replaces the current one. */
    public function nextDir(int $n): string
    {
        return $this->dir("pages/$n-next");
    }

    /** An image by its hash. Older versions may use one that a later conversion replaced. */
    public function assetFile(string $hash): ?string
    {
        return File::glob($this->dir("pages/*/$hash.png"))[0] ?? File::glob($this->dir("archive/*/pages/*/$hash.png"))[0] ?? null;
    }

    public function originalPath(): string
    {
        return $this->dir("original.{$this->extension}");
    }
}
