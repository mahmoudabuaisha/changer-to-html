<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DocumentVersion extends Model
{
    public $timestamps = false;

    protected $fillable = ['revision', 'reason', 'model', 'created_at'];

    protected $casts = ['created_at' => 'datetime'];

    public function json(): string
    {
        return (string) gzdecode($this->model);
    }
}
