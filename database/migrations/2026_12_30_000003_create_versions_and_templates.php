<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('document_versions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('document_id')->constrained()->cascadeOnDelete();
            $table->unsignedInteger('revision');
            $table->string('reason', 16); // converted | auto | manual | restore | corners | mode | reconvert
            $table->binary('model');      // gzip
            $table->timestamp('created_at');
            $table->unique(['document_id', 'revision']);
        });

        Schema::create('templates', function (Blueprint $table) {
            $table->id();
            $table->string('title');
            $table->longText('model');
            $table->json('fields');
            $table->string('items', 32)->nullable();       // the table whose rows are typed in
            $table->string('next_number', 64)->nullable(); // set when invoice numbers run in sequence
            $table->string('extension', 8);
            $table->timestamps();
        });

        Schema::table('documents', function (Blueprint $table) {
            $table->foreignId('template_id')->nullable()->constrained()->nullOnDelete();
            $table->boolean('from_template')->default(false); // stays true when the template is deleted
        });
    }

    public function down(): void
    {
        Schema::table('documents', function (Blueprint $table) {
            $table->dropConstrainedForeignId('template_id');
            $table->dropColumn('from_template');
        });
        Schema::dropIfExists('templates');
        Schema::dropIfExists('document_versions');
    }
};
