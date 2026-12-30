<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('documents', function (Blueprint $table) {
            $table->id();
            $table->string('title');
            $table->char('file_hash', 64);
            $table->string('extension', 8);
            $table->string('analyzer', 16);
            $table->string('status', 16)->default('queued')->index(); // queued | working | ready | failed
            $table->string('step', 16)->nullable();                   // opening, clean, find, read, build, check
            $table->string('error', 48)->nullable();
            $table->unsignedInteger('revision')->default(0);
            $table->longText('model')->nullable();
            $table->unsignedInteger('input_tokens')->default(0);
            $table->unsignedInteger('output_tokens')->default(0);
            $table->unsignedInteger('cost_micro_usd')->default(0);
            $table->timestamps();
            $table->unique(['file_hash', 'analyzer']);
        });

        Schema::create('document_changes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('document_id')->constrained()->cascadeOnDelete();
            $table->unsignedInteger('revision');
            $table->string('token_id', 32);
            $table->text('old_value')->nullable();
            $table->text('new_value')->nullable();
            $table->timestamp('created_at');
            $table->index(['document_id', 'revision']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('document_changes');
        Schema::dropIfExists('documents');
    }
};
