<?php

namespace App\Http\Controllers;

use App\Documents\Revisions;
use App\Models\Document;
use App\Models\DocumentVersion;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class VersionController extends Controller
{
    public function index(Document $document): JsonResponse
    {
        return response()->json($document->versions()->latest('id')->get(['id', 'revision', 'reason', 'created_at'])
            ->map(fn (DocumentVersion $v): array => ['id' => $v->id, 'revision' => $v->revision, 'reason' => $v->reason, 'created_at' => $v->created_at->toIso8601String()]));
    }

    public function store(Document $document, Revisions $revisions): JsonResponse
    {
        abort_unless($document->status === 'ready', 409, 'not_ready');
        $revisions->keep($document, 'manual');

        return $this->index($document)->setStatusCode(201);
    }

    public function show(Document $document, DocumentVersion $version): JsonResponse
    {
        return response()->json(json_decode($version->json()));
    }

    public function restore(Request $request, Document $document, DocumentVersion $version, Revisions $revisions): JsonResponse
    {
        $revisions->restore($document, $version, $request->validate(['revision' => ['required', 'integer']])['revision']);

        return response()->json(['revision' => $document->refresh()->revision]);
    }
}
