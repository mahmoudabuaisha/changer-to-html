<?php

namespace App\Documents;

use App\Models\Document;
use App\Models\DocumentVersion;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/** Saves edits, and keeps earlier versions together with the page images they were made from. */
final class Revisions
{
    private const AUTO_MINUTES = 5;

    private const KEEP_AUTO = 50;

    /**
     * @param  array<string, mixed>  $model
     * @return array{revision: int, contentHash: string, changes: int}
     */
    public function save(Document $document, array $model): array
    {
        return DB::transaction(function () use ($model, $document): array {
            $doc = $this->lock($document, $model['revision']);
            $stored = json_decode($doc->model, true);
            $changes = $this->keepOriginals($model, $stored);
            $model['revision'] = $doc->revision + 1;
            $model['id'] = $stored['id'];
            $model['convertedContentHash'] = $stored['convertedContentHash'];
            $model['contentHash'] = DocumentBuilder::contentHash($model['pages']);
            $last = $doc->versions()->latest('id')->first();
            if ($changes !== [] && ($last === null || $last->created_at->lt(now()->subMinutes(self::AUTO_MINUTES)))) {
                $this->keep($doc, $last === null ? 'converted' : 'auto');
            }
            $doc->update(['model' => self::encode($model), 'revision' => $model['revision'], 'page_count' => count($model['pages'])]);
            $this->log($doc, $changes);

            return ['revision' => $model['revision'], 'contentHash' => $model['contentHash'], 'changes' => count($changes)];
        });
    }

    /** Keeps the document as it is now. A version the user asked for is never pruned. */
    public function keep(Document $doc, string $reason): void
    {
        if ($doc->model === null) {
            return;
        }
        $version = $doc->versions()->firstOrCreate(['revision' => $doc->revision], ['reason' => $reason, 'model' => gzencode($doc->model), 'created_at' => now()]);
        if ($reason === 'manual' && $version->reason !== 'converted') {
            $version->update(['reason' => $reason]);
        }
        $old = $doc->versions()->where('reason', 'auto')->latest('id')->skip(self::KEEP_AUTO)->take(1000)->pluck('id');
        $doc->versions()->whereIn('id', $old)->delete();
    }

    /** Puts an earlier version back. The current one is kept first, so this can be reversed too. */
    public function restore(Document $document, DocumentVersion $version, int $revision): void
    {
        DB::transaction(function () use ($document, $version, $revision): void {
            $doc = $this->lock($document, $revision);
            $this->keep($doc, 'restore');
            $model = json_decode($version->json(), true);
            $stored = json_decode($doc->model, true);
            $model['revision'] = $doc->revision + 1;
            $changes = self::difference(self::tokens($stored), self::tokens($model));
            $images = $this->imagesOf($doc, $version->revision);
            $doc->update(['model' => self::encode($model), 'revision' => $model['revision'], 'page_count' => count($model['pages'])]);
            $this->log($doc, $changes);
            // Last, because files cannot be rolled back.
            if ($images !== null) {
                $this->archive($doc, $revision);
                $this->replaceImages($doc, $images);
            }
        });
    }

    /** Copies the page images aside before a conversion replaces them. */
    public function archive(Document $doc, int $revision): void
    {
        $to = $doc->dir("archive/$revision");
        if (! is_dir($to)) {
            File::ensureDirectoryExists("$to.tmp");
            File::copyDirectory($doc->dir('pages'), "$to.tmp/pages");
            // A page that is being converted right now is not part of this version.
            foreach (File::glob("$to.tmp/pages/*-next") as $unfinished) {
                File::deleteDirectory($unfinished);
            }
            File::copy($doc->dir('pages.json'), "$to.tmp/pages.json");
            File::moveDirectory("$to.tmp", $to);
        }
    }

    /** Puts the images of the current revision back after a conversion failed. */
    public function unarchive(Document $doc): void
    {
        if (is_dir($images = $doc->dir("archive/{$doc->revision}"))) {
            $this->replaceImages($doc, $images);
        }
    }

    private function replaceImages(Document $doc, string $from): void
    {
        File::deleteDirectory($doc->dir('pages'));
        File::copyDirectory("$from/pages", $doc->dir('pages'));
        File::copy("$from/pages.json", $doc->dir('pages.json'));
    }

    /** An archive holds the images in use up to its revision, so the first one at or after a version fits it. */
    private function imagesOf(Document $doc, int $revision): ?string
    {
        $all = array_filter(array_map(fn (string $d): int => (int) basename($d), File::glob($doc->dir('archive/*'), GLOB_ONLYDIR)), fn (int $r): bool => $r >= $revision);

        return $all === [] ? null : $doc->dir('archive/'.min($all));
    }

    private function lock(Document $document, int $revision): Document
    {
        $doc = Document::lockForUpdate()->findOrFail($document->id);
        abort_if($doc->status !== 'ready' || $doc->revision !== $revision, 409, 'stale_revision');

        return $doc;
    }

    /**
     * What the original said is written once; an editor cannot rewrite it.
     *
     * @param  array<string, mixed>  $model
     * @param  array<string, mixed>  $stored
     * @return list<array{string, ?string, ?string}>
     */
    public function keepOriginals(array &$model, array $stored): array
    {
        $before = self::tokens($stored);
        foreach ($model['pages'] as &$page) {
            foreach ($page['elements'] as &$e) {
                if (! isset($e['body'])) {
                    continue;
                }
                foreach ($e['body']['lines'] as &$line) {
                    foreach ($line['tokens'] as &$t) {
                        $t['evidence']['originalText'] = $before[$t['id']]['evidence']['originalText'] ?? null;
                    }
                    unset($t);
                }
                unset($line);
            }
            unset($e);
        }
        unset($page);

        return self::difference($before, self::tokens($model));
    }

    /**
     * @param  array<string, array<string, mixed>>  $old
     * @param  array<string, array<string, mixed>>  $new
     * @return list<array{string, ?string, ?string}>
     */
    private static function difference(array $old, array $new): array
    {
        $out = [];
        foreach ($new as $id => $t) {
            if (($old[$id]['text'] ?? null) !== $t['text']) {
                $out[] = [(string) $id, $old[$id]['text'] ?? null, $t['text']];
            }
        }
        foreach (array_diff_key($old, $new) as $id => $t) {
            $out[] = [(string) $id, $t['text'], null];
        }

        return $out;
    }

    /** @param list<array{string, ?string, ?string}> $changes */
    private function log(Document $doc, array $changes): void
    {
        foreach ($changes as [$id, $old, $new]) {
            $doc->changes()->create(['revision' => $doc->revision, 'token_id' => $id, 'old_value' => $old, 'new_value' => $new, 'created_at' => now()]);
        }
    }

    /** @param array<string, mixed> $model */
    public static function encode(array $model): string
    {
        return json_encode($model, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
    }

    /**
     * @param  array<string, mixed>  $model
     * @return array<string, array<string, mixed>>
     */
    private static function tokens(array $model): array
    {
        $out = [];
        foreach ($model['pages'] as $page) {
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    foreach ($line['tokens'] as $t) {
                        $out[$t['id']] = $t;
                    }
                }
            }
        }

        return $out;
    }
}
