<?php

namespace App\Http\Controllers;

use App\Documents\DocumentAnalyzer;
use App\Models\Document;
use Illuminate\Http\JsonResponse;

/** What the settings page shows. The key itself never leaves the server; only whether there is one. */
class SettingsController extends Controller
{
    public function __invoke(DocumentAnalyzer $analyzer): JsonResponse
    {
        return response()->json([
            'analyzer' => $analyzer->name(),
            'has_key' => filled(config('documents.claude.key')),
            'model' => config('documents.claude.model'),
            'input_price' => config('documents.claude.input_price'),
            'output_price' => config('documents.claude.output_price'),
            'cost_micro_usd' => (int) Document::sum('cost_micro_usd'),
            'documents' => Document::count(),
            'folder' => storage_path('app/private/documents'),
        ]);
    }
}
