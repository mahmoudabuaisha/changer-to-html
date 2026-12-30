<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A document whose changing items are marked as fields. It keeps its own copy of the page images. */
class Template extends Model
{
    protected $fillable = ['title', 'model', 'fields', 'items', 'next_number', 'extension'];

    protected $casts = ['fields' => 'array'];

    public function dir(string $file = ''): string
    {
        return storage_path("app/private/templates/{$this->id}".($file === '' ? '' : "/$file"));
    }
}
