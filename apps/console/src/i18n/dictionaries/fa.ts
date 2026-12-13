import type { TranslationKey } from './en.js';

/**
 * Persian dictionary (production/staging default, RTL).
 *
 * Typed as a partial map on purpose: any key omitted here falls back to the
 * English dictionary at runtime instead of rendering an empty or raw key.
 * Technical contract values (event enums, UUIDs, timestamps, JSON, ordering
 * tokens) stay untranslated at the call site.
 */
export const fa: Partial<Record<TranslationKey, string>> = {
  // The product name is a proper noun and stays in English (English fallback).
  'document.title': 'کنسول حسابرسی مدیریت',

  'common.signOut': 'خروج',
  'common.tryAgain': 'تلاش دوباره',
  'common.clearFilters': 'پاک‌کردن فیلترها',
  'common.cancelRequest': 'لغو درخواست',
  'common.notRecorded': 'ثبت نشده',
  'common.explicitlyNull': 'صریحاً تهی',
  'common.unexpectedValue': 'مقدار غیرمنتظره',
  'common.notDetermined': 'تعیین نشده',
  'common.masked': 'پوشانده‌شده',
  'common.any': 'همه',
  'common.count': 'تعداد',
  'common.loading': 'در حال بارگذاری…',

  'nav.primary': 'اصلی',
  'nav.events': 'رویدادهای حسابرسی',
  'nav.batches': 'دسته‌ها',
  'nav.skipToContent': 'پرش به محتوا',

  'header.subtitle': 'کنسول حسابرسی فقط‌خواندنی',
  'header.devAuthDisabled': 'احراز هویت توسعه غیرفعال',
  'header.devAuthTitle':
    'حالت توسعه: احراز هویت Keycloak غیرفعال است. برای محیط تولید مناسب نیست.',

  'theme.toLight': 'تغییر به پوسته روشن',
  'theme.toDark': 'تغییر به پوسته تیره',

  'language.label': 'زبان',
  'language.fa': 'فارسی',
  'language.en': 'English',

  'signIn.title': 'ورود',
  'signIn.description':
    'برای دسترسی به کنسول حسابرسی فقط‌خواندنی از حساب سازمانی خود استفاده کنید.',
  'signIn.devDescription':
    'حالت توسعه: احراز هویت Keycloak غیرفعال است. به‌عنوان یک کاربر توسعه مصنوعی ادامه دهید.',
  'signIn.bypassNote':
    'دور زدن فقط مخصوص توسعه است. این احراز هویت تولیدی نیست و نباید بیرون از توسعه محلی استفاده شود.',
  'signIn.submit': 'ورود با Keycloak',
  'signIn.devSubmit': 'ادامه به‌عنوان کاربر توسعه',
  'signIn.notice.callbackRejected':
    'ورود تأیید نشد: این درخواست ورود موجود نیست، قبلاً استفاده شده یا منقضی شده است. از پایین یک ورود جدید آغاز کنید.',
  'signIn.notice.callbackFailed':
    'ورود کامل نشد. از پایین یک ورود جدید آغاز کنید.',
  'signIn.notice.sessionExpired':
    'نشست شما پایان یافته است. برای ادامه دوباره وارد شوید.',
  'signIn.notice.silentCheckTimeout':
    'ارائه‌دهنده هویت به بررسی پس‌زمینه ورود پاسخ نداد. برای ورود صریح از دکمه زیر استفاده کنید.',
  'signIn.notice.logoutStateRejected':
    'خروج انجام شد، اما بازگشت تأیید نشد. برای ادامه دوباره وارد شوید.',
  'signIn.notice.storageUnavailable':
    'این مرورگر نمی‌تواند تراکنش کوتاه‌مدت ورود را ذخیره کند. اجازه ذخیره داده سایت برای این مبدأ را بدهید و دوباره تلاش کنید.',
  'signIn.notice.signedOut': 'شما خارج شده‌اید.',
  'signIn.error.initialization':
    'احراز هویت کامل نشد. ارائه‌دهنده هویت را بررسی کنید و دوباره وارد شوید.',
  'signIn.error.timeout':
    'ارائه‌دهنده هویت به‌موقع پاسخ نداد. دوباره وارد شوید.',
  'signIn.error.callback':
    'ورود کامل نشد. از این صفحه یک ورود جدید آغاز کنید.',
  'signIn.error.session':
    'نشست شما پایان یافته است. برای ادامه دوباره وارد شوید.',
  'signIn.error.logout':
    'خروج در ارائه‌دهنده هویت کامل نشد. نشست محلی شما پاک شده است.',
  'signIn.error.storage':
    'این مرورگر نمی‌تواند تراکنش کوتاه‌مدت ورود را ذخیره کند. ورود نمی‌تواند ادامه یابد.',

  'authGate.callback': 'ورود کامل می‌شود…',
  'authGate.connecting': 'اتصال به ارائه‌دهنده هویت…',
  'authGate.errorTitle': 'احراز هویت در دسترس نیست',
  'authGate.errorFallback':
    'ارائه‌دهنده هویت در دسترس نبود. دوباره وارد شوید.',

  'state.errorTitle': 'مشکلی پیش آمد',
  'state.unauthorizedTitle': 'دسترسی رد شد',
  'state.unauthorizedDescription':
    'شما وارد شده‌اید، اما حساب شما مجوز audit-read موردنیاز برای مشاهده این منبع را ندارد. اگر فکر می‌کنید باید دسترسی داشته باشید با مدیر تماس بگیرید.',
  'state.authDevTitle': 'دور زدن توسعه توکن حامل ندارد',
  'state.authDevDescription':
    'احراز هویت Keycloak برای این ساخت توسعه غیرفعال است، بنابراین هیچ توکن دسترسی به API حسابرسی ارسال نمی‌شود. API مرجع است؛ این احراز هویت تولیدی نیست. دور زدن توسعه را غیرفعال و وارد شوید، یا از API توسعه‌ای استفاده کنید که بدون توکن حامل کار می‌کند.',
  'state.sessionTitle': 'دوباره وارد شوید',
  'state.sessionMessage':
    'نشست حسابرسی شما پایان یافته است. برای ادامه دوباره وارد شوید.',

  'rateLimit.title': 'درخواست‌های حسابرسی بیش از حد',
  'rateLimit.waitUnknown':
    'API حسابرسی این مرورگر را محدود کرده است. کمی صبر کنید و دوباره تلاش کنید.',
  'rateLimit.waitSeconds':
    'API حسابرسی از این مرورگر خواسته است صبر کند. {seconds} ثانیه دیگر می‌توانید دوباره تلاش کنید.',
  'rateLimit.elapsed':
    'بازه انتظار درخواستی گذشته است. اکنون می‌توانید دوباره تلاش کنید.',

  'events.title': 'رویدادهای حسابرسی',
  'events.description':
    'کاوشگر رویدادهای حسابرسی فقط‌خواندنی. فیلترها و اندازه صفحه قابل اشتراک‌گذاری هستند.',
  'events.invalidQueryTitle': 'پرس‌وجوی حسابرسی نامعتبر',
  'events.loading': 'در حال بارگذاری رویدادهای حسابرسی…',
  'events.timeoutTitle': 'درخواست حسابرسی منقضی شد',
  'events.timeoutMessage':
    'API حسابرسی در 15 ثانیه پاسخ نداد. هیچ داده‌ای از پاسخ قدیمی نمایش داده نشد.',
  'events.cancelledTitle': 'درخواست حسابرسی لغو شد',
  'events.cancelledMessage':
    'درخواست پیش از پاسخ API حسابرسی لغو شد.',
  'events.badRequestTitle': 'پرس‌وجوی حسابرسی رد شد',
  'events.badRequestMessage':
    '{message} برای ادامه از صفحه اول دوباره شروع کنید.',
  'events.errorTitle': 'رویدادهای حسابرسی بارگذاری نشدند',
  'events.errorUnexpected':
    'خطای غیرمنتظره هنگام بارگذاری رویدادهای حسابرسی.',
  'events.emptyFilteredTitle': 'هیچ رویدادی مطابقت نداشت',
  'events.emptyFilteredDescription':
    'هیچ رویداد ذخیره‌شده‌ای با فیلترهای فعال مطابقت ندارد.',
  'events.emptyTitle': 'هنوز رویداد حسابرسی ثبت نشده است',
  'events.emptyDescription':
    'وقتی تولیدکننده‌ها رویداد منتشر کنند و دریافت، آن‌ها را ذخیره کند، اینجا نمایش داده می‌شوند.',
  'events.pagination': 'صفحه‌بندی رویدادهای حسابرسی',
  'events.firstPage': 'صفحه اول',
  'events.nextPage': 'صفحه بعد',

  'filters.formLabel': 'فیلترهای رویداد حسابرسی',
  'filters.open': 'فیلترها',
  'filters.panelLabel': 'پنل فیلترهای رویداد',
  'filters.timeRanges': 'بازه‌های زمانی',
  'filters.classification': 'طبقه‌بندی',
  'filters.advanced': 'فیلترهای پیشرفته',
  'filters.localTimeHint':
    'زمان محلی؛ به‌صورت UTC در قالب RFC 3339 ارسال می‌شود',
  'filters.ordering': 'ترتیب',
  'filters.pageSize': 'اندازه صفحه',
  'filters.limitHint': 'پیش‌تنظیم‌ها: {presets}؛ سفارشی 1–200',
  'filters.apply': 'اعمال فیلترها',
  'filters.clear': 'پاک‌کردن فیلترها',
  'filters.receivedAscNote':
    'جدیدترین رویدادها پس از تأخیر نمایان‌شدن دریافت ظاهر می‌شوند؛ این ترتیب بلادرنگ نیست.',
  'filters.shareNote':
    'فیلترها و اندازه صفحه در URL قابل اشتراک‌گذاری هستند. نشانگر صفحه‌بندی مبهم فقط در همین ورودی تاریخچه مرورگر می‌ماند و هرگز در URL قرار نمی‌گیرد.',
  'filters.field.from': 'رخداد از',
  'filters.field.to': 'رخداد تا',
  'filters.field.receivedFrom': 'دریافت از',
  'filters.field.receivedTo': 'دریافت تا',
  'filters.field.category': 'دسته‌بندی',
  'filters.field.action': 'عملیات',
  'filters.field.outcome': 'نتیجه',
  'filters.field.producerId': 'تولیدکننده',
  'filters.field.sourceProduct': 'محصول مبدأ',
  'filters.field.sourceEnvironment': 'محیط مبدأ',
  'filters.field.actorType': 'نوع کنشگر',
  'filters.field.actorId': 'شناسه کنشگر',
  'filters.field.entityType': 'نوع موجودیت',
  'filters.field.entityId': 'شناسه موجودیت',
  'filters.field.batchId': 'شناسه دسته',
  'filters.field.requestId': 'شناسه درخواست',
  'filters.field.correlationId': 'شناسه همبستگی',
  'filters.placeholder.producerId': 'admin-console-dev',
  'filters.placeholder.sourceProduct': 'admin-console',
  'filters.placeholder.actorId': 'شناسه متعارف کنشگر',
  'filters.placeholder.entityType': 'user',
  'filters.placeholder.entityId': 'شناسه موجودیت',
  'filters.placeholder.batchId': '00000000-0000-4000-8000-000000000000',
  'filters.placeholder.requestId': 'مرجع همبستگی درخواست',
  'filters.placeholder.correlationId': 'مرجع همبستگی',
  'filters.error.dstNonexistent':
    'این زمان محلی به دلیل تغییر ساعت تابستانی وجود ندارد.',
  'filters.error.invalidLocalDateTime':
    'یک تاریخ و زمان محلی معتبر وارد کنید.',
  'filters.error.limit':
    'اندازه صفحه باید یک عدد صحیح بین 1 و 200 باشد.',

  'activeFilters.label': 'پرس‌وجوی فعال رویداد',
  'activeFilters.title': 'پرس‌وجوی فعال',
  'activeFilters.none': 'بدون فیلتر',
  'activeFilters.remove': 'حذف فیلتر {label}',
  'activeFilters.clearAll': 'پاک‌کردن همه فیلترها',
  'activeFilters.showingPrefix': 'نمایش',
  'activeFilters.eventSingular': 'رویداد',
  'activeFilters.eventPlural': 'رویداد',
  'activeFilters.order': 'ترتیب',
  'activeFilters.pageSize': 'اندازه صفحه',
  'activeFilters.more': 'نتایج بیشتری موجود است',
  'activeFilters.last': 'آخرین صفحه',

  'table.caption':
    'رویدادهای حسابرسی ذخیره‌شده. انتخاب یک رویداد جزئیات فقط‌خواندنی آن را باز می‌کند. شناسه‌های کنشگر هرگز در این فهرست نمایش داده نمی‌شوند.',
  'table.occurred': 'رخداد',
  'table.category': 'دسته‌بندی',
  'table.action': 'عملیات',
  'table.outcome': 'نتیجه',
  'table.actorType': 'نوع کنشگر',
  'table.actorId': 'شناسه کنشگر',
  'table.entity': 'موجودیت',
  'table.source': 'مبدأ',
  'table.eventId': 'شناسه رویداد',

  'detail.title': 'جزئیات رویداد',
  'detail.description':
    'پاکت رویداد ذخیره‌شده و محتوای متعارف. فقط‌خواندنی.',
  'detail.back': 'بازگشت به رویدادها →',
  'detail.invalidTitle': 'شناسه رویداد نامعتبر',
  'detail.invalidDescription':
    'شناسه رویداد در این URL یک UUID متعارف نیست، بنابراین هیچ درخواستی به API حسابرسی ارسال نشد.',
  'detail.loading': 'در حال بارگذاری رویداد…',
  'detail.notFoundTitle': 'رویداد یافت نشد',
  'detail.notFoundDescription':
    'این رویداد در ذخیره‌سازی داغ نیست، یا شناسه ناشناخته است.',
  'detail.malformedTitle': 'پاسخ غیرمنتظره رویداد',
  'detail.malformedMessage':
    'API حسابرسی پاسخی برگرداند که رویداد ذخیره‌شده نیست. هیچ داده رویدادی نمایش داده نشد.',
  'detail.errorTitle': 'رویداد بارگذاری نشد',
  'detail.unexpectedError':
    'خطای غیرمنتظره هنگام بارگذاری رویداد.',
  'detail.envelope.title': 'پاکت ذخیره‌شده',
  'detail.envelope.description':
    'فیلدهای پاکت سمت سرور، جدا از محتوای رویداد.',
  'detail.field.publicEventId': 'شناسه عمومی رویداد',
  'detail.field.receivedAt': 'دریافت‌شده در',
  'detail.field.producer': 'تولیدکننده',
  'detail.field.redaction': 'پوشاندن',
  'detail.redaction.applied': 'پوشاندن اعمال شد',
  'detail.redaction.none': 'پوشاندنی اعمال نشد',
  'detail.redaction.appliedNote':
    'مقادیر حساس محتوا پیش از ذخیره پوشانده شدند. مقادیر اصلی نگهداری نمی‌شوند.',
  'detail.redaction.noneNote':
    'مقادیر محتوا پوشانده نشدند؛ این داده پردازش‌شده سرویس است و ادعای محرمانگی کامل نیست.',
  'detail.redactedPaths': 'مسیرهای پوشانده‌شده',
  'detail.redactedNoneApplied':
    'هیچ مسیر پوشانده‌شده‌ای برگردانده نشد.',
  'detail.redactedNone': 'هیچ مقداری در این رویداد پوشانده نشد.',
  'detail.classification.title': 'طبقه‌بندی',
  'detail.classification.description':
    'طبقه‌بندی متعارف رویداد، پیش از محتوای ساختاریافته.',
  'detail.field.schemaVersion': 'نسخه طرح‌واره',
  'detail.field.sourceProduct': 'محصول مبدأ',
  'detail.field.sourceEnvironment': 'محیط مبدأ',
  'detail.field.category': 'دسته‌بندی',
  'detail.field.action': 'عملیات',
  'detail.field.outcome': 'نتیجه',
  'detail.actor.title': 'کنشگر',
  'detail.actor.absent': 'کنشگر برای این رویداد ثبت نشده است.',
  'detail.actor.null': 'کنشگر برای این رویداد صریحاً تهی است.',
  'detail.actor.unexpected': 'کنشگر شکل غیرمنتظره دارد.',
  'detail.field.actorType': 'نوع کنشگر',
  'detail.field.actorId': 'شناسه کنشگر',
  'detail.field.actorIdentifier': 'شناسه کنشگر',
  'detail.field.displayName': 'نام نمایشی',
  'detail.entity.title': 'موجودیت',
  'detail.entity.absent': 'موجودیت برای این رویداد ثبت نشده است.',
  'detail.entity.null': 'موجودیت برای این رویداد صریحاً تهی است.',
  'detail.entity.unexpected': 'موجودیت شکل غیرمنتظره دارد.',
  'detail.field.entityType': 'نوع موجودیت',
  'detail.field.entityId': 'شناسه موجودیت',
  'detail.field.entityLabel': 'برچسب موجودیت',
  'detail.change.title': 'تغییر',
  'detail.change.description':
    'تصاویر ساختاریافته قبل/بعد/تلاش‌شده. مقادیر تودرتو فقط‌خواندنی هستند.',
  'detail.change.absent': 'هیچ تغییری برای این رویداد ثبت نشده است.',
  'detail.change.null': 'تغییر برای این رویداد صریحاً تهی است.',
  'detail.change.unexpected': 'تغییر شکل غیرمنتظره دارد.',
  'detail.change.empty':
    'شیء تغییر بدون مقادیر قبل، بعد یا تلاش‌شده برگردانده شد.',
  'detail.change.before': 'قبل',
  'detail.change.after': 'بعد',
  'detail.change.attempted': 'تلاش‌شده',
  'detail.error.title': 'خطا',
  'detail.error.absent': 'خطا برای این رویداد ثبت نشده است.',
  'detail.error.null': 'خطا برای این رویداد صریحاً تهی است.',
  'detail.error.unexpected': 'خطا شکل غیرمنتظره دارد.',
  'detail.error.code': 'کد خطا',
  'detail.error.message': 'پیام خطا',
  'detail.error.noMessage': 'پیامی ارائه نشده است',
  'detail.context.title': 'زمینه',
  'detail.context.description':
    'نمای JSON ایمن؛ مقادیر فرار داده می‌شوند و هرگز اجرا نمی‌شوند.',
  'detail.context.absent': 'زمینه برای این رویداد ثبت نشده است.',
  'detail.context.null': 'زمینه برای این رویداد صریحاً تهی است.',
  'detail.metadata.title': 'فراداده',
  'detail.metadata.description':
    'نمای JSON ایمن؛ مقادیر فرار داده می‌شوند و هرگز اجرا نمی‌شوند.',
  'json.array': 'آرایه',
  'json.object': 'شیء',
  'json.itemSingular': 'مورد',
  'json.itemPlural': 'مورد',
  'json.fieldSingular': 'فیلد',
  'json.fieldPlural': 'فیلد',
  'json.unavailable': 'مقدار دیگر قابل نمایش نیست.',
  'detail.metadata.absent': 'فراداده برای این رویداد ثبت نشده است.',
  'detail.metadata.null': 'فراداده برای این رویداد صریحاً تهی است.',
  'detail.batch.title': 'دسته',
  'detail.batch.none': 'این رویداد بخشی از یک دسته نیست.',
  'detail.batch.unexpected': 'ارجاع دسته شکل غیرمنتظره دارد.',
  'detail.field.batchId': 'شناسه دسته',
  'detail.field.batchSequence': 'ترتیب دسته',
  'detail.field.batchTotal': 'مجموع دسته',
  'detail.batch.open': 'بازکردن نتیجه مشتق‌شده دسته',
  'detail.batch.noLink':
    'هیچ ارجاع دسته قابل استفاده برگردانده نشد، بنابراین پیوند دسته ارائه نمی‌شود.',

  'batches.title': 'نتیجه دسته',
  'batches.description':
    'نتیجه مشتق‌شده و فقط‌خواندنی دسته از رویدادهای ذخیره‌شده و ردهای منتسب.',
  'batches.formLabel': 'جست‌وجوی دسته',
  'batches.producerLabel': 'شناسه تولیدکننده',
  'batches.batchLabel': 'شناسه دسته',
  'batches.producerRequired': 'شناسه تولیدکننده را وارد کنید.',
  'batches.producerInvalid':
    'شناسه تولیدکننده باید 1 تا 64 نویسه شامل حروف کوچک، رقم یا خط تیره باشد و با حرف یا رقم شروع شود.',
  'batches.batchRequired': 'UUID دسته را وارد کنید.',
  'batches.batchInvalid':
    'شناسه دسته باید یک UUID متعارف با حروف کوچک باشد.',
  'batches.submit': 'جست‌وجوی دسته',
  'batches.shareNote':
    'جست‌وجو قابل اشتراک‌گذاری است: هر دو شناسه در URL کدگذاری می‌شوند. نتایج دسته در زمان درخواست مشتق می‌شوند؛ فهرست دسته‌ای وجود ندارد.',
  'batches.emptyTitle': 'جست‌وجوی یک دسته',
  'batches.emptyDescription':
    'شناسه تولیدکننده مورد اعتماد و UUID متعارف دسته را وارد کنید تا نتیجه مشتق‌شده را ببینید. فهرست دسته‌ای وجود ندارد.',
  'batches.invalidTitle': 'جست‌وجوی دسته نامعتبر',
  'batches.invalidMessage':
    'شناسه تولیدکننده یا دسته در این URL متعارف نیست، بنابراین هیچ درخواستی به API حسابرسی ارسال نشد. مقادیر بالا را اصلاح کنید و دوباره جست‌وجو کنید.',
  'batches.loading': 'در حال بارگذاری نتیجه دسته…',
  'batches.notFoundTitle': 'دسته یافت نشد',
  'batches.notFoundDescription':
    'هیچ مورد ذخیره‌شده یا رد منتسبی برای این تولیدکننده و دسته یافت نشد. شناسه‌های بالا را اصلاح کنید و دوباره تلاش کنید.',
  'batches.malformedTitle': 'پاسخ غیرمنتظره دسته',
  'batches.malformedMessage':
    'API حسابرسی پاسخی برگرداند که نتیجه دسته نیست. هیچ داده دسته‌ای نمایش داده نشد.',
  'batches.errorTitle': 'نتیجه دسته بارگذاری نشد',
  'batches.unexpectedError':
    'خطای غیرمنتظره هنگام بارگذاری نتیجه دسته.',

  'batch.identity.title': 'هویت دسته',
  'batch.identity.description':
    'مشتق از رویدادهای ذخیره‌شده و ردهای دریافت منتسب.',
  'batch.status.IN_PROGRESS.description':
    'موارد هنوز مشاهده می‌شوند؛ این دسته کامل نشده و هیچ موفقیتی القا نمی‌شود.',
  'batch.status.INCOMPLETE.description':
    'پنجره کهنگی با موارد گمشده سپری شد؛ این دسته کامل یا موفق نیست.',
  'batch.status.COMPLETE.description':
    'موارد اعلام‌شده مشاهده شدند؛ نتیجه کلی زیر نهایی است.',
  'batch.status.INTEGRITY_ERROR.description':
    'یک مشکل سازگاری مانع نتیجه عادی است. نتیجه عادی با مشکلات یکپارچگی سرکوب می‌شود، نه اینکه فقط در انتظار باشد.',
  'batch.status.unknown':
    'این وضعیت توسط این نسخه کنسول شناخته نمی‌شود؛ هیچ تکمیل، موفقیت یا شکستی استنباط نمی‌شود.',
  'batch.outcome.title': 'نتیجه کلی',
  'batch.outcome.integritySuppressed':
    'نتیجه کلی عادی با مشکلات یکپارچگی زیر سرکوب شده است؛ در انتظار نیست و نباید موفقیت تلقی شود.',
  'batch.outcome.notDefined':
    'نتیجه کلی برای دسته‌ای که هنوز در جریان یا ناقص است تعریف نشده است.',
  'batch.outcome.unrecognized':
    'نتیجه کلی برای وضعیت ناشناخته نمایش داده نمی‌شود.',
  'batch.outcome.missing':
    'API برای این دسته کامل نتیجه کلی برنگرداند.',
  'batch.outcome.unexpected':
    'نتیجه کلی برگردانده‌شده شکل غیرمنتظره دارد.',
  'batch.outcome.label': 'نتیجه کلی',
  'batch.counts.title': 'تعدادها',
  'batch.counts.description':
    'تنها مجموع اعلام‌شده و تعداد گمشده می‌توانند تهی باشند. هیچ مجموعی ساخته نمی‌شود.',
  'batch.count.declaredTotal': 'مجموع اعلام‌شده',
  'batch.count.observedCount': 'تعداد مشاهده‌شده',
  'batch.count.succeededCount': 'تعداد موفق',
  'batch.count.failedCount': 'تعداد ناموفق',
  'batch.count.missingCount': 'تعداد گمشده',
  'batch.integrity.title': 'مشکلات یکپارچگی',
  'batch.integrity.description':
    'هر مشکل برگردانده‌شده به ترتیب API نمایش داده می‌شود؛ محتوای ردها و هش‌ها هرگز نمایش داده نمی‌شوند.',
  'batch.integrity.none': 'هیچ مشکل یکپارچگی گزارش نشد.',
  'batch.integrity.unrecognized': 'مشکل یکپارچگی ناشناخته',
  'batch.integrity.unrecognizedCode': '{code} (ناشناخته)',
  'batch.integrity.count': 'تعداد:',
  'batch.timestamps.title': 'زمان‌ها',
  'batch.timestamps.description':
    'کرانه‌های اولین و آخرین رخداد/دریافت از موارد ذخیره‌شده.',
  'batch.timestamps.firstOccurredAt': 'اولین رخداد در',
  'batch.timestamps.lastOccurredAt': 'آخرین رخداد در',
  'batch.timestamps.firstReceivedAt': 'اولین دریافت در',
  'batch.timestamps.lastReceivedAt': 'آخرین دریافت در',
  'batch.warnings.title': 'داده برگردانده‌شده با قرارداد ناسازگار است',
  'batch.warnings.note':
    'مقادیر همان‌گونه که برگردانده شده‌اند نمایش داده می‌شوند؛ کنسول آن‌ها را دوباره محاسبه نمی‌کند.',
  'batch.warning.countsShape':
    'تعدادهای مشاهده‌شده، موفق و ناموفق همگی اعداد صحیح غیرتهی نیستند.',
  'batch.warning.countsSum':
    'مجموع تعدادهای موفق و ناموفق با تعداد مشاهده‌شده برابر نیست.',
  'batch.warning.nonFinalDeclared':
    'یک دسته غیرنهایی باید مجموع اعلام‌شده برگرداند.',
  'batch.warning.nonFinalMissing':
    'یک دسته غیرنهایی باید تعداد گمشده حداقل یک برگرداند.',
  'batch.warning.nonFinalOutcome':
    'نتیجه کلی پیش از تکمیل برگردانده شد.',
  'batch.warning.issuesWithoutStatus':
    'مشکلات یکپارچگی بدون وضعیت INTEGRITY_ERROR برگردانده شدند.',
  'batch.warning.completeDeclared':
    'یک دسته کامل باید مجموع اعلام‌شده برگرداند.',
  'batch.warning.completeMissing':
    'یک دسته کامل باید تعداد گمشده صفر برگرداند.',
  'batch.warning.completeOutcome':
    'یک دسته کامل باید نتیجه کلی برگرداند.',
  'batch.warning.integrityOutcome':
    'یک دسته با خطای یکپارچگی نباید نتیجه کلی عادی برگرداند.',
  'batch.warning.integrityIssues':
    'یک دسته با خطای یکپارچگی باید حداقل یک مشکل یکپارچگی برگرداند.',

  'notFound.title': 'یافت نشد',
  'notFound.description': 'صفحه درخواستی وجود ندارد.',
  'notFound.emptyTitle': 'چیزی اینجا نیست',
  'notFound.emptyDescription':
    'صفحه‌ای که به دنبال آن بودید بخشی از کنسول نیست.',
  'notFound.link': 'رفتن به رویدادهای حسابرسی',
};
