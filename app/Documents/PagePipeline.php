<?php

namespace App\Documents;

use App\Models\Document;
use Illuminate\Support\Facades\File;

/** Takes one page from its raw image to a finished page of the model. Every step leaves its result on disk. */
final class PagePipeline
{
    public function __construct(private readonly Toolbox $tools, private readonly DocumentAnalyzer $analyzer, private readonly DocumentBuilder $builder, private readonly SelfCheck $check) {}

    /**
     * Straightens the page, finds its text and reads it.
     *
     * @param  array{kind: string, widthMm: ?float, heightMm: ?float, fonts: list<string>}  $info
     * @param  callable(string): void  $step
     */
    public function read(Document $doc, string $dir, int $n, array $info, callable $step): Analysis
    {
        $corners = is_file("$dir/corners.json");
        $digital = $info['kind'] === 'digital_pdf' && ! $corners;
        if (! is_file("$dir/clean.json")) {
            $step('clean');
            if ($digital) {
                File::copy("$dir/raw.png", "$dir/page.png");
                File::put("$dir/clean.json", json_encode(['kind' => 'digital_pdf', 'corners' => null, 'chosenBy' => 'auto', 'matrix' => [1, 0, 0, 0, 1, 0, 0, 0, 1]]));
            } else {
                $this->tools->python('clean.py', ["$dir/raw.png", "$dir/page.png", "$dir/clean.json", ...($corners ? ["$dir/corners.json"] : [])]);
            }
        }
        $clean = File::json("$dir/clean.json");
        if (! is_file("$dir/layout.json")) {
            $step('find');
            $size = $info['widthMm'] !== null && $clean['kind'] !== 'photo' ? [(string) $info['widthMm'], (string) $info['heightMm']] : [];
            $this->tools->python('analyze.py', ["$dir/page.png", $dir, ...$size, ...($digital ? [$doc->originalPath(), (string) $n] : [])]);
        }
        if (! is_file("$dir/reading.json")) {
            $step('read');
            $layout = File::json("$dir/layout.json");
            $analysis = $layout['segments'] === [] ? new Analysis([], 'ocr', 'other') : $this->analyzer->analyze($layout, $dir);
            File::put("$dir/reading.json", json_encode($analysis->toArray(), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
            $this->charge($doc, $analysis->inputTokens, $analysis->outputTokens);
        }

        return Analysis::fromArray(File::json("$dir/reading.json"));
    }

    /**
     * Rebuilds the page and compares it with the original.
     *
     * @param  array{kind: string, widthMm: ?float, heightMm: ?float, fonts: list<string>}  $info
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @param  callable(string): void  $step
     * @return array<string, mixed> the page for the model
     */
    public function build(Document $doc, string $dir, int $n, array $info, Analysis $analysis, ?array $currency, string $scope, callable $step): array
    {
        if (is_file("$dir/built.json")) {
            return File::json("$dir/built.json");
        }
        $layout = File::json("$dir/layout.json");
        $clean = File::json("$dir/clean.json");
        if ($clean['kind'] === 'digital_pdf' && ($layout['textLayer'] ?? null) !== 'trusted') {
            $clean['kind'] = 'scan'; // its text layer was missing or garbled, so the picture was read instead
        }
        $source = [
            'fileHash' => "sha256:{$doc->file_hash}", 'pageIndex' => $n - 1,
            'originalImage' => 'sha256:'.hash_file('sha256', "$dir/raw.png"), 'cleanImage' => 'sha256:'.hash_file('sha256', "$dir/page.png"),
        ];
        $make = fn (Analysis $a): BuiltPage => $this->builder->page($layout, $a, $n, $source, $clean, $currency, $scope);
        $step('build');
        $built = $make($analysis);
        if ($built->segments !== []) {
            $step('check');
            [$built, $in, $out] = $this->check->run($built, $analysis, $make, $dir, $layout);
            $this->charge($doc, $in, $out);
        }
        $page = $built->page;
        File::put("$dir/built.json", json_encode($page, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));

        return $page;
    }

    private function charge(Document $doc, int $in, int $out): void
    {
        if ($in + $out === 0) {
            return;
        }
        $c = config('documents.claude');
        $doc->increment('input_tokens', $in, ['output_tokens' => $doc->output_tokens + $out, 'cost_micro_usd' => $doc->cost_micro_usd + (int) round($in * $c['input_price'] + $out * $c['output_price'])]);
    }
}
