<?php

namespace App\Providers;

use App\Documents\ClaudeAnalyzer;
use App\Documents\DocumentAnalyzer;
use App\Documents\LocalAnalyzer;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(DocumentAnalyzer::class, function ($app) {
            $choice = config('documents.analyzer');
            $claude = $choice === 'claude' || ($choice === 'auto' && filled(config('documents.claude.key')));

            return $app->make($claude ? ClaudeAnalyzer::class : LocalAnalyzer::class);
        });
    }
}
