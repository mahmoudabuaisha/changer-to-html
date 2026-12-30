<?php

namespace App\Documents;

use App\Models\Document;
use App\Models\Template;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

final class Templates
{
    public function __construct(private readonly Revisions $revisions) {}

    /**
     * @param  array<string, mixed>  $model
     * @param  array<string, mixed>  $about
     */
    public function create(Document $doc, array $model, array $about): Template
    {
        abort_unless($doc->status === 'ready', 409, 'not_ready');
        $stored = json_decode($doc->model, true);
        $this->revisions->keepOriginals($model, $stored);
        // Keeps the hash of what was signed, so a filled document leaves signatures out.
        $model['convertedContentHash'] = $stored['convertedContentHash'];
        $model['contentHash'] = DocumentBuilder::contentHash($model['pages']);

        return DB::transaction(function () use ($doc, $model, $about): Template {
            $template = Template::create($about + ['model' => Revisions::encode($model), 'extension' => $doc->extension]);
            $this->copyFiles($doc->dir(), $template->dir(), $doc->extension);
            // Images added or restored from an older conversion live in an archive.
            foreach ($model['pages'] as $page) {
                foreach (array_column($page['elements'], 'asset') as $asset) {
                    $name = substr((string) $asset, 7).'.png';
                    if (File::glob($template->dir("pages/*/$name")) === [] && ($from = $doc->assetFile(substr((string) $asset, 7))) !== null) {
                        File::copy($from, $template->dir("pages/1/$name"));
                    }
                }
            }

            return $template;
        });
    }

    /** @param array<string, mixed> $model */
    public function fill(Template $template, array $model, string $title, ?string $number): Document
    {
        return DB::transaction(function () use ($template, $model, $title, $number): Document {
            $locked = Template::lockForUpdate()->findOrFail($template->id);
            $stored = json_decode($locked->model, true);
            $this->revisions->keepOriginals($model, $stored);
            // Not a file the user uploaded, so it gets a hash of its own and never answers for one.
            $doc = Document::create(['title' => $title, 'file_hash' => bin2hex(random_bytes(32)), 'analyzer' => 'template', 'extension' => $locked->extension, 'status' => 'ready', 'revision' => 1, 'page_count' => count($model['pages']), 'template_id' => $locked->id, 'from_template' => true]);
            $model = ['id' => "doc_{$doc->id}", 'title' => $title, 'revision' => 1, 'convertedContentHash' => $stored['convertedContentHash'], 'contentHash' => DocumentBuilder::contentHash($model['pages'])] + $model;
            $doc->update(['model' => Revisions::encode($model)]);
            $this->copyFiles($locked->dir(), $doc->dir(), $locked->extension);
            if ($locked->next_number !== null && $number !== null && ($next = self::following($number)) !== null) {
                $locked->next_number = $next;
            }
            $locked->touch();

            return $doc;
        });
    }

    /** The same rule as following() in template.ts: 0147 becomes 0148, in the same digits. */
    public static function following(string $number): ?string
    {
        if (preg_match('/^(.*?)([0-9]+|[٠-٩]+)([^0-9٠-٩]*)$/u', $number, $m) !== 1) {
            return null;
        }
        $arabic = mb_str_split('٠١٢٣٤٥٦٧٨٩');
        $digits = str_split(str_replace($arabic, range(0, 9), $m[2]));
        for ($i = count($digits) - 1; $i >= 0 && $digits[$i] === '9'; $i--) {
            $digits[$i] = '0';
        }
        $i < 0 ? array_unshift($digits, '1') : $digits[$i] = (string) ($digits[$i] + 1);
        $next = implode('', $digits);

        return $m[1].(ctype_digit($m[2]) ? $next : str_replace(range(0, 9), $arabic, $next)).$m[3];
    }

    private function copyFiles(string $from, string $to, string $extension): void
    {
        File::ensureDirectoryExists($to);
        File::copyDirectory("$from/pages", "$to/pages");
        foreach (['pages.json', "original.$extension"] as $file) {
            File::copy("$from/$file", "$to/$file");
        }
    }
}
