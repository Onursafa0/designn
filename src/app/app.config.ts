import { ApplicationConfig, APP_INITIALIZER, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { importProvidersFrom } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { routes } from './app.routes';
import { TranslateService, provideTranslateService, provideTranslateLoader } from '@ngx-translate/core';
import { TranslateHttpLoader, TRANSLATE_HTTP_LOADER_CONFIG } from '@ngx-translate/http-loader';
import { firstValueFrom } from 'rxjs';
import { launchrpaEmbedAssetRoot } from './core/embed-asset-base';

function appTranslateInitializer(translate: TranslateService) {
  return () => {
    translate.addLangs(['en', 'tr']);
    translate.setFallbackLang('en');
    const lang = localStorage.getItem('selectedLanguage') || 'en';
    return firstValueFrom(translate.use(lang));
  };
}

function translateLoaderConfigFactory(): { prefix: string; suffix: string } {
  const root = launchrpaEmbedAssetRoot();
  if (root) {
    return { prefix: new URL('assets/i18n/', root).href, suffix: '.json' };
  }
  return { prefix: './assets/i18n/', suffix: '.json' };
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withHashLocation()),
    provideHttpClient(),
    provideAnimations(),
    importProvidersFrom(ReactiveFormsModule),
    { provide: TRANSLATE_HTTP_LOADER_CONFIG, useFactory: translateLoaderConfigFactory },
    ...provideTranslateService({
      fallbackLang: 'en',
      loader: provideTranslateLoader(TranslateHttpLoader)
    }),
    {
      provide: APP_INITIALIZER,
      useFactory: appTranslateInitializer,
      multi: true,
      deps: [TranslateService]
    }
  ]
};
