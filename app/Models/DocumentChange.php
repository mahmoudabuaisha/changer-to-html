<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DocumentChange extends Model
{
    public $timestamps = false;

    protected $fillable = ['document_id', 'revision', 'token_id', 'old_value', 'new_value', 'created_at'];

    protected $casts = ['created_at' => 'datetime'];
}
