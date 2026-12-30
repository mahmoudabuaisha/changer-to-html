<?php

namespace App\Jobs;

use App\Documents\Analysis;
use App\Documents\DocumentAnalyzer;
use App\Documents\DocumentBuilder;
use App\Documents\ModelValidator;
use App\Documents\PipelineException;
use App\Documents\Toolbox;
use App\Models\Document;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\File;
use Throwable;

/** Each step leaves its result on disk, so a retry continues from the step that failed. */
class ConvertDocument implements ShouldQueue
{
    use Queueable;

    public int $timeout = 900;

    public int $tries = 1;

    public function __construct(public int $documentId) {}

    public function handle(Toolbox $tools, DocumentAnalyzer $analyzer, DocumentBuilder $builder, ModelValidator $validator): void
    {
        $doc = Document::find($this->documentId);
        if ($doc === null) {
            return;
        }
        try {
            $doc->update(['status' => 'working', 'step' => 'clean', 'error' => null]);
            if (! is_file($doc->dir('layout.json'))) {
                $tools->python('intake.py', [$doc->originalPath(), $doc->dir('page.png')]);
                $tools->python('analyze.py', [$doc->dir('page.png'), $doc->dir()]);
            }
            $layout = File::json($doc->dir('layout.json'));
            if ($layout['segments'] === []) {
                throw new PipelineException('no_text_found');
            }

            $doc->update(['step' => 'read']);
            if (! is_file($doc->dir('reading.json'))) {
                $analysis = $analyzer->analyze($layout, $doc->dir());
                File::put($doc->dir('reading.json'), json_encode($analysis->toArray(), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
                $c = config('documents.claude');
                $doc->update(['input_tokens' => $analysis->inputTokens, 'output_tokens' => $analysis->outputTokens, 'cost_micro_usd' => (int) round($analysis->inputTokens * $c['input_price'] + $analysis->outputTokens * $c['output_price'])]);
            }
            $analysis = Analysis::fromArray(File::json($doc->dir('reading.json')));

            $doc->update(['step' => 'build']);
            $image = 'sha256:'.hash_file('sha256', $doc->dir('page.png'));
            $model = $builder->build($layout, $analysis, "doc_{$doc->id}", $doc->title, ['originalImage' => $image, 'fileHash' => "sha256:{$doc->file_hash}"]);
            $json = json_encode($model, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            if (! $validator->isValid($json)) {
                throw new PipelineException('invalid_model');
            }
            $doc->update(['model' => $json, 'revision' => 1, 'status' => 'ready', 'step' => null]);
        } catch (Throwable $e) {
            $doc->update(['status' => 'failed', 'error' => $e instanceof PipelineException ? $e->getMessage() : 'unexpected']);
            if (! $e instanceof PipelineException) {
                // Class and place only: a message or trace could carry document text.
                logger()->error('Conversion failed', ['document' => $doc->id, 'type' => $e::class, 'at' => basename($e->getFile()).':'.$e->getLine()]);
                if (app()->runningUnitTests()) {
                    throw $e;
                }
            }
        }
    }

    public function failed(): void
    {
        Document::whereKey($this->documentId)->where('status', '!=', 'ready')->update(['status' => 'failed', 'error' => 'unexpected']);
    }
}
