<?php

namespace App\Http\Controllers;

use App\Documents\Templates;
use App\Http\Requests\FillTemplateRequest;
use App\Http\Requests\StoreTemplateRequest;
use App\Models\Document;
use App\Models\Template;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class TemplateController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(Template::latest('updated_at')->get(['id', 'title', 'next_number', 'updated_at'])
            ->map(fn (Template $t): array => $t->only(['id', 'title', 'next_number']) + ['updated_at' => $t->updated_at->toIso8601String()]));
    }

    public function store(StoreTemplateRequest $request, Templates $templates): JsonResponse
    {
        $template = $templates->create(Document::findOrFail($request->integer('document_id')), $request->document(), $request->safe(['title', 'fields', 'items', 'next_number']));

        return response()->json(['id' => $template->id], 201);
    }

    public function show(Template $template): JsonResponse
    {
        return response()->json($template->only(['id', 'title', 'fields', 'items', 'next_number']) + ['model' => json_decode($template->model)]);
    }

    public function destroy(Template $template): JsonResponse
    {
        $dir = $template->dir();
        $template->delete();
        File::deleteDirectory($dir);

        return response()->json(null, 204);
    }

    public function fill(FillTemplateRequest $request, Template $template, Templates $templates): JsonResponse
    {
        $doc = $templates->fill($template, $request->document(), $request->validated('title'), $request->validated('number'));

        return response()->json(['id' => $doc->id], 201);
    }

    public function asset(Template $template, string $hash): BinaryFileResponse
    {
        $file = File::glob($template->dir("pages/*/$hash.png"))[0] ?? abort(404);

        return response()->file($file, ['Content-Type' => 'image/png', 'Cache-Control' => 'private, max-age=31536000, immutable']);
    }
}
