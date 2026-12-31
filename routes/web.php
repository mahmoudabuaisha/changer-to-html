<?php

use App\Http\Controllers\DocumentController;
use App\Http\Controllers\SettingsController;
use App\Http\Controllers\TemplateController;
use App\Http\Controllers\VersionController;
use Illuminate\Support\Facades\Route;

Route::prefix('api/documents')->controller(DocumentController::class)->whereNumber('document')->group(function () {
    Route::get('/', 'index');
    Route::post('/', 'store');
    Route::get('{document}', 'show');
    Route::get('{document}/status', 'status');
    Route::put('{document}', 'update');
    Route::post('{document}/retry', 'retry');
    Route::post('{document}/proofread', 'proofread');
    Route::post('{document}/command', 'command');
    Route::post('{document}/reconvert', 'reconvert');
    Route::get('{document}/pages/{page}/{view}', 'image')->whereNumber('page')->whereIn('view', ['raw', 'clean']);
    Route::post('{document}/pages/{page}/corners', 'corners')->whereNumber('page');
    Route::post('{document}/pages/{page}/mode', 'mode')->whereNumber('page');
    Route::post('{document}/pages/{page}/pictures', 'picture')->whereNumber('page');
    Route::get('{document}/export', 'export');
    Route::get('{document}/changes', 'changes');
    Route::get('{document}/assets/{hash}', 'asset')->where('hash', '[0-9a-f]{64}');
});

Route::prefix('api/documents/{document}/versions')->controller(VersionController::class)->whereNumber(['document', 'version'])->scopeBindings()->group(function () {
    Route::get('/', 'index');
    Route::post('/', 'store');
    Route::get('{version}', 'show');
    Route::post('{version}/restore', 'restore');
});

Route::prefix('api/templates')->controller(TemplateController::class)->whereNumber('template')->group(function () {
    Route::get('/', 'index');
    Route::post('/', 'store');
    Route::get('{template}', 'show');
    Route::delete('{template}', 'destroy');
    Route::post('{template}/documents', 'fill');
    Route::get('{template}/assets/{hash}', 'asset')->where('hash', '[0-9a-f]{64}');
});

Route::get('api/settings', SettingsController::class);

Route::view('/{path?}', 'app')->where('path', '((documents|templates)/\d+|settings)?');
