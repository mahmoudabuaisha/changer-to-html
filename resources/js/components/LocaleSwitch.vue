<script setup lang="ts">
import { locale, setLocale } from '../i18n.ts';
</script>

<template>
  <button class="btn" :lang="locale === 'ar' ? 'en' : 'ar'" @click="setLocale(locale === 'ar' ? 'en' : 'ar')">{{ locale === 'ar' ? 'English' : 'العربية' }}</button>
</template>
