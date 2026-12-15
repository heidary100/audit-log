import type { TranslationKey } from './en.js';

/**
 * Exhaustive Persian dictionary (production/staging default, RTL).
 *
 * Idiomatic security and compliance terminology is used across all UI copy,
 * while canonical contract values (event enums, UUIDs, RFC 3339 UTC instants,
 * JSON keys, `[REDACTED]`, ordering tokens) remain untranslated.
 */
export const fa: Record<TranslationKey, string> = {
  'brand.name': 'کنسول گزارش‌های حسابرسی',
  'document.title': 'کنسول گزارش‌های حسابرسی',

  'common.signOut': 'خروج',
  'common.tryAgain': 'تلاش دوباره',
  'common.clearFilters': 'پاک‌کردن فیلترها',
  'common.cancelRequest': 'لغو درخواست',
  'common.notRecorded': 'ثبت نشده',
  'common.explicitlyNull': 'مقدار null ثبت شده',
  'common.unexpectedValue': 'مقدار نامعتبر',
  'common.notDetermined': 'نامشخص',
  'common.masked': 'پنهان‌شده',
  'common.any': 'همه',
  'common.loading': 'در حال بارگذاری…',
  'common.copy': 'کپی {label}',
  'common.copied': '{label} کپی شد',
  'common.readOnlyLedger': 'دفتر کل فقط‌خواندنی',
  'common.readOnlyDetail': 'سوابق تغییرناپذیر · بدون امکان ویرایش یا حذف',
  'common.menuOpen': 'باز کردن منوی ناوبری',
  'common.menuClose': 'بستن منوی ناوبری',

  'nav.primary': 'منوی اصلی',
  'nav.events': 'رویدادهای حسابرسی',
  'nav.batches': 'وضعیت دسته‌ها',
  'nav.skipToContent': 'پرش به محتوای اصلی',

  'header.subtitle': 'مشاهده فقط‌خواندنی گزارش‌های حسابرسی',
  'header.devAuthDisabled': 'احراز هویت توسعه غیرفعال',
  'header.devAuthTitle':
    'حالت توسعه: ورود با Keycloak غیرفعال است و برای محیط عملیاتی مناسب نیست.',

  'theme.toLight': 'تغییر به پوسته روشن',
  'theme.toDark': 'تغییر به پوسته تیره',

  'language.label': 'زبان',
  'language.fa': 'فارسی',
  'language.en': 'English',

  'datePicker.open': 'باز کردن تقویم برای {label}',
  'datePicker.dialogLabel': 'تقویم {label}',
  'datePicker.calendarJalali': 'شمسی',
  'datePicker.calendarGregorian': 'میلادی',
  'datePicker.prevMonth': 'ماه قبل',
  'datePicker.nextMonth': 'ماه بعد',
  'datePicker.month': 'ماه',
  'datePicker.year': 'سال',
  'datePicker.today': 'امروز',
  'datePicker.hour': 'ساعت',
  'datePicker.minute': 'دقیقه',
  'datePicker.utcPreview': 'معادل UTC:',
  'datePicker.dstNonexistent':
    'این ساعت محلی به‌دلیل تغییر ساعت فصلی وجود ندارد.',
  'datePicker.clear': 'پاک‌کردن',
  'datePicker.done': 'تأیید',
  'datePicker.placeholderFa': '۱۴۰۵/۰۹/۲۳ ۱۴:۳۰',
  'datePicker.placeholderEn': 'YYYY-MM-DDTHH:mm',

  'signIn.title': 'ورود به کنسول',
  'signIn.description':
    'برای مشاهده و بررسی گزارش‌های حسابرسی، با حساب کاربری سازمانی خود وارد شوید.',
  'signIn.devDescription':
    'حالت توسعه: احراز هویت Keycloak غیرفعال است. به‌عنوان کاربر آزمایشی توسعه ادامه دهید.',
  'signIn.bypassNote':
    'این حالت فقط مخصوص توسعه محلی است و نباید در محیط عملیاتی استفاده شود.',
  'signIn.submit': 'ورود با Keycloak',
  'signIn.devSubmit': 'ادامه به‌عنوان کاربر توسعه',
  'signIn.securityNote': 'احراز هویت OIDC PKCE S256 · دسترسی فقط‌خواندنی',
  'signIn.notice.callbackRejected':
    'تأیید ورود انجام نشد: درخواست ورود نامعتبر، منقضی یا پیش‌تر مصرف شده است. از دکمه زیر دوباره وارد شوید.',
  'signIn.notice.callbackFailed':
    'فرآیند ورود تکمیل نشد. لطفاً دوباره تلاش کنید.',
  'signIn.notice.sessionExpired':
    'نشست کاربری شما منقضی شده است. برای ادامه دوباره وارد شوید.',
  'signIn.notice.silentCheckTimeout':
    'بررسی خودکار نشست از سوی سرویس احراز هویت پاسخ نداد. برای ورود از دکمه زیر استفاده کنید.',
  'signIn.notice.logoutStateRejected':
    'خروج انجام شد، اما بازگشت از سرویس هویت قابل تأیید نبود. برای ادامه دوباره وارد شوید.',
  'signIn.notice.storageUnavailable':
    'مرورگر امکان ذخیره موقت اطلاعات ورود را ندارد. ذخیره داده‌های سایت را فعال کرده و دوباره تلاش کنید.',
  'signIn.notice.signedOut': 'با موفقیت از سامانه خارج شدید.',
  'signIn.error.initialization':
    'راه‌اندازی احراز هویت با خطا مواجه شد. وضعیت سرویس هویت را بررسی کرده و دوباره وارد شوید.',
  'signIn.error.timeout':
    'سرویس احراز هویت در زمان مقرر پاسخ نداد. دوباره تلاش کنید.',
  'signIn.error.callback':
    'ورود تکمیل نشد. فرآیند ورود را از این صفحه دوباره آغاز کنید.',
  'signIn.error.session':
    'نشست شما به پایان رسیده است. برای ادامه دوباره وارد شوید.',
  'signIn.error.logout':
    'خروج در سرویس احراز هویت کامل نشد، اما نشست محلی شما با موفقیت پاک شد.',
  'signIn.error.storage':
    'مرورگر امکان ذخیره اطلاعات کوتاه‌مدت ورود را ندارد و ادامه ورود ممکن نیست.',

  'authGate.callback': 'در حال تکمیل ورود…',
  'authGate.connecting': 'در حال اتصال به سرویس احراز هویت…',
  'authGate.errorTitle': 'سرویس احراز هویت در دسترس نیست',
  'authGate.errorFallback':
    'ارتباط با سرویس احراز هویت برقرار نشد. لطفاً دوباره وارد شوید.',

  'state.errorTitle': 'خطا در پردازش درخواست',
  'state.unauthorizedTitle': 'عدم دسترسی',
  'state.unauthorizedDescription':
    'احراز هویت شما انجام شده است، اما حساب کاربری شما مجوز خواندن گزارش‌های حسابرسی را ندارد. در صورت نیاز با مدیر سامانه تماس بگیرید.',
  'state.authDevTitle': 'حالت آزمایشی توسعه بدون توکن دسترسی است',
  'state.authDevDescription':
    'احراز هویت Keycloak در این بیلد توسعه غیرفعال است و توکن دسترسی به API حسابرسی ارسال نمی‌شود. API همچنان مرجع اصلی بررسی دسترسی است؛ برای دریافت داده، حالت توسعه را غیرفعال کرده و وارد شوید یا از API سازگار با توسعه استفاده کنید.',
  'state.sessionTitle': 'نیاز به ورود مجدد',
  'state.sessionMessage':
    'نشست حسابرسی شما پایان یافته است. برای ادامه دوباره وارد شوید.',

  'rateLimit.title': 'محدودیت تعداد درخواست‌ها',
  'rateLimit.waitUnknown':
    'سرویس حسابرسی موقتاً درخواست‌های این مرورگر را محدود کرده است. لحظاتی بعد دوباره تلاش کنید.',
  'rateLimit.waitSeconds':
    'تعداد درخواست‌ها از حد مجاز گذشته است. لطفاً {seconds} ثانیه صبر کرده و دوباره تلاش کنید.',
  'rateLimit.elapsed':
    'زمان انتظار به پایان رسید. اکنون می‌توانید دوباره درخواست بدهید.',

  'events.title': 'رویدادهای حسابرسی',
  'events.description':
    'کاوشگر فقط‌خواندنی گزارش‌های ثبت‌شده. فیلترها و اندازه صفحه از طریق نشانی قابل اشتراک‌گذاری هستند.',
  'events.invalidQueryTitle': 'پارامترهای جست‌وجو نامعتبر است',
  'events.loading': 'در حال دریافت رویدادهای حسابرسی…',
  'events.timeoutTitle': 'زمان پاسخ‌گویی به پایان رسید',
  'events.timeoutMessage':
    'سرویس حسابرسی ظرف ۱۵ ثانیه پاسخ نداد. برای جلوگیری از نمایش اطلاعات قدیمی، داده‌ای بارگذاری نشد.',
  'events.cancelledTitle': 'درخواست لغو شد',
  'events.cancelledMessage':
    'درخواست پیش از دریافت پاسخ از سرویس حسابرسی لغو شد.',
  'events.badRequestTitle': 'درخواست جست‌وجو پذیرفته نشد',
  'events.badRequestMessage':
    '{message} برای ادامه، جست‌وجو را از صفحه اول آغاز کنید.',
  'events.errorTitle': 'بارگذاری رویدادهای حسابرسی ناموفق بود',
  'events.errorUnexpected':
    'هنگام دریافت رویدادهای حسابرسی خطای غیرمنتظره‌ای رخ داد.',
  'events.emptyFilteredTitle': 'رویدادی با این فیلترها یافت نشد',
  'events.emptyFilteredDescription':
    'هیچ رویداد ذخیره‌شده‌ای با شرایط انتخاب‌شده مطابقت ندارد.',
  'events.emptyTitle': 'هنوز رویداد حسابرسی ثبت نشده است',
  'events.emptyDescription':
    'پس از ارسال و ثبت رویدادها توسط سرویس‌های تولیدکننده، گزارش‌ها در این بخش نمایش داده می‌شوند.',
  'events.pagination': 'صفحه‌بندی رویدادهای حسابرسی',
  'events.firstPage': 'صفحه اول',
  'events.nextPage': 'صفحه بعد',

  'filters.formLabel': 'فیلترهای جست‌وجوی رویداد',
  'filters.open': 'فیلترها',
  'filters.panelLabel': 'پنل فیلترهای رویداد',
  'filters.timeRanges': 'بازه زمانی (تقویم شمسی)',
  'filters.presetsLabel': 'بازه‌های آماده',
  'filters.preset.15m': '۱۵ دقیقه اخیر',
  'filters.preset.1h': '۱ ساعت اخیر',
  'filters.preset.24h': '۲۴ ساعت اخیر',
  'filters.preset.7d': '۷ روز اخیر',
  'filters.preset.today': 'امروز',
  'filters.advanced': 'فیلترهای پیشرفته ردیابی',
  'filters.localTimeHint': 'زمان محلی شما؛ به صورت UTC (RFC 3339) ارسال می‌شود',
  'filters.ordering': 'ترتیب نمایش',
  'filters.order.occurredDesc': 'جدیدترین رخداد (occurredAt.desc)',
  'filters.order.receivedAsc': 'قدیمی‌ترین دریافت (receivedAt.asc)',
  'filters.pageSize': 'تعداد در هر صفحه',
  'filters.apply': 'اعمال فیلترها',
  'filters.clear': 'پاک‌کردن فیلترها',
  'filters.receivedAscNote':
    'رویدادهای جدید پس از تأخیر پردازش و ثبت ظاهر می‌شوند؛ این ترتیب نمایش بلادرنگ نیست.',
  'filters.shareNote':
    'فیلترها و اندازه صفحه در نشانی (URL) ذخیره می‌شوند. نشانگر صفحه‌بندی فقط در تاریخچه همین مرورگر نگهداری شده و هرگز در نشانی قرار نمی‌گیرد.',
  'filters.field.from': 'زمان رخداد از',
  'filters.field.to': 'زمان رخداد تا',
  'filters.field.receivedFrom': 'زمان ثبت از',
  'filters.field.receivedTo': 'زمان ثبت تا',
  'filters.field.category': 'رده‌بندی',
  'filters.field.action': 'عملیات',
  'filters.field.outcome': 'نتیجه',
  'filters.field.producerId': 'شناسه تولیدکننده',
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
  'filters.placeholder.requestId': 'شناسه ردیابی درخواست',
  'filters.placeholder.correlationId': 'شناسه همبستگی زنجیره',
  'filters.error.dstNonexistent':
    'این زمان محلی به‌دلیل تغییر ساعت فصلی وجود ندارد.',
  'filters.error.invalidLocalDateTime':
    'لطفاً تاریخ و ساعت محلی معتبر وارد کنید.',
  'filters.error.limit':
    'تعداد در هر صفحه باید عددی صحیح بین ۱ تا ۲۰۰ باشد.',

  'activeFilters.label': 'فیلترهای فعال جست‌وجو',
  'activeFilters.title': 'فیلترهای فعال',
  'activeFilters.none': 'بدون فیلتر',
  'activeFilters.remove': 'حذف فیلتر {label}',
  'activeFilters.clearAll': 'پاک‌کردن همه فیلترها',
  'activeFilters.showingPrefix': 'نمایش',
  'activeFilters.eventSingular': 'رویداد',
  'activeFilters.eventPlural': 'رویداد',
  'activeFilters.order': 'ترتیب',
  'activeFilters.pageSize': 'اندازه صفحه',
  'activeFilters.more': 'صفحه بعدی موجود است',
  'activeFilters.last': 'پایان نتایج',

  'table.caption':
    'فهرست رویدادهای حسابرسی ثبت‌شده. برای مشاهده جزئیات روی شناسه رویداد کلیک کنید. شناسه شخصی کنشگر در این فهرست نمایش داده نمی‌شود.',
  'table.occurred': 'زمان رخداد',
  'table.category': 'رده‌بندی',
  'table.action': 'عملیات',
  'table.outcome': 'نتیجه',
  'table.actorType': 'نوع کنشگر',
  'table.actorId': 'شناسه کنشگر',
  'table.entity': 'موجودیت',
  'table.source': 'مبدأ',
  'table.eventId': 'شناسه رویداد',

  'detail.title': 'جزئیات رویداد',
  'detail.description':
    'اطلاعات ثبت سرور و محتوای ساختاریافته رویداد. فقط‌خواندنی.',
  'detail.back': 'بازگشت به فهرست رویدادها →',
  'detail.invalidTitle': 'شناسه رویداد نامعتبر است',
  'detail.invalidDescription':
    'شناسه موجود در نشانی از قالب استاندارد UUID پیروی نمی‌کند، بنابراین درخواستی به سرویس ارسال نشد.',
  'detail.loading': 'در حال دریافت جزئیات رویداد…',
  'detail.notFoundTitle': 'رویداد یافت نشد',
  'detail.notFoundDescription':
    'این رویداد در مخزن جاری وجود ندارد یا شناسه آن نادرست است.',
  'detail.malformedTitle': 'پاسخ غیرمنتظره از سرویس',
  'detail.malformedMessage':
    'پاسخ دریافتی از API با ساختار استاندارد رویداد مطابقت ندارد و قابل نمایش نیست.',
  'detail.errorTitle': 'دریافت جزئیات رویداد ناموفق بود',
  'detail.unexpectedError':
    'هنگام دریافت جزئیات رویداد خطای غیرمنتظره‌ای رخ داد.',
  'detail.summary.title': 'خلاصه رویداد',
  'detail.field.occurredAt': 'زمان رخداد',
  'detail.envelope.title': 'فراداده ثبت سرور',
  'detail.envelope.description':
    'اطلاعات تکمیلی ثبت در سرور، جدا از محتوای اصلی رویداد.',
  'detail.field.publicEventId': 'شناسه عمومی رویداد',
  'detail.field.receivedAt': 'زمان ثبت در سرور',
  'detail.field.producer': 'تولیدکننده',
  'detail.field.redaction': 'وضعیت پنهان‌سازی',
  'detail.redaction.applied': 'پنهان‌سازی انجام شده',
  'detail.redaction.none': 'بدون پنهان‌سازی',
  'detail.redaction.appliedNote':
    'مقادیر حساس پیش از ذخیره‌سازی پنهان شده‌اند و نسخه اصلی نگهداری نمی‌شود.',
  'detail.redaction.noneNote':
    'هیچ مقداری در این رویداد پنهان نشده است؛ داده‌های نمایشی پردازش‌شده توسط سرویس هستند.',
  'detail.redactedPaths': 'مسیرهای پنهان‌شده',
  'detail.redactedNoneApplied': 'مسیر پنهان‌شده‌ای گزارش نشده است.',
  'detail.redactedNone': 'هیچ فیلدی در این رویداد پنهان نشده است.',
  'detail.classification.title': 'رده‌بندی رویداد',
  'detail.classification.description':
    'مشخصات متعارف رویداد پیش از نمایش محتوای تفصیلی.',
  'detail.field.schemaVersion': 'نسخه طرح‌واره',
  'detail.field.sourceProduct': 'محصول مبدأ',
  'detail.field.sourceEnvironment': 'محیط مبدأ',
  'detail.field.category': 'رده‌بندی',
  'detail.field.action': 'عملیات',
  'detail.field.outcome': 'نتیجه',
  'detail.actor.title': 'کنشگر',
  'detail.actor.absent': 'اطلاعات کنشگر برای این رویداد ثبت نشده است.',
  'detail.actor.null': 'فیلد کنشگر با مقدار null ثبت شده است.',
  'detail.actor.unexpected': 'ساختار فیلد کنشگر غیرمنتظره است.',
  'detail.field.actorType': 'نوع کنشگر',
  'detail.field.actorId': 'شناسه کنشگر',
  'detail.field.actorIdentifier': 'شناسه مرجع کنشگر',
  'detail.field.displayName': 'نام نمایشی',
  'detail.entity.title': 'موجودیت هدف',
  'detail.entity.absent': 'موجودیتی برای این رویداد ثبت نشده است.',
  'detail.entity.null': 'فیلد موجودیت با مقدار null ثبت شده است.',
  'detail.entity.unexpected': 'ساختار فیلد موجودیت غیرمنتظره است.',
  'detail.field.entityType': 'نوع موجودیت',
  'detail.field.entityId': 'شناسه موجودیت',
  'detail.field.entityLabel': 'برچسب موجودیت',
  'detail.change.title': 'تغییرات داده',
  'detail.change.description':
    'تصویر وضعیت داده پیش و پس از تغییر یا مقدار درخواستی. مقادیر فقط‌خواندنی هستند.',
  'detail.change.absent': 'تغییری برای این رویداد ثبت نشده است.',
  'detail.change.null': 'فیلد تغییرات با مقدار null ثبت شده است.',
  'detail.change.unexpected': 'ساختار فیلد تغییرات غیرمنتظره است.',
  'detail.change.empty':
    'شیء تغییرات بدون مقادیر پیشین، جدید یا درخواستی ثبت شده است.',
  'detail.change.before': 'وضعیت پیشین',
  'detail.change.after': 'وضعیت جدید',
  'detail.change.attempted': 'مقدار درخواستی',
  'detail.error.title': 'جزئیات خطا',
  'detail.error.absent': 'خطایی برای این رویداد ثبت نشده است.',
  'detail.error.null': 'فیلد خطا با مقدار null ثبت شده است.',
  'detail.error.unexpected': 'ساختار فیلد خطا غیرمنتظره است.',
  'detail.error.code': 'کد خطا',
  'detail.error.message': 'پیام خطا',
  'detail.error.noMessage': 'پیامی ثبت نشده است',
  'detail.context.title': 'بستر اجرا (Context)',
  'detail.context.description':
    'نمایش امن JSON؛ تمام مقادیر صرفاً به‌صورت متن نمایش داده می‌شوند و هرگز اجرا نمی‌شوند.',
  'detail.context.absent': 'اطلاعات بستر اجرا برای این رویداد ثبت نشده است.',
  'detail.context.null': 'فیلد بستر اجرا با مقدار null ثبت شده است.',
  'detail.metadata.title': 'فراداده (Metadata)',
  'detail.metadata.description':
    'نمایش امن JSON؛ تمام مقادیر صرفاً به‌صورت متن نمایش داده می‌شوند و هرگز اجرا نمی‌شوند.',
  'json.array': 'آرایه',
  'json.object': 'شیء',
  'json.itemSingular': 'مورد',
  'json.itemPlural': 'مورد',
  'json.fieldSingular': 'فیلد',
  'json.fieldPlural': 'فیلد',
  'json.unavailable': 'نمایش این مقدار امکان‌پذیر نیست.',
  'json.expandAll': 'باز کردن همه',
  'json.collapseAll': 'بستن همه',
  'json.copy': 'کپی JSON',
  'detail.metadata.absent': 'فراداده‌ای برای این رویداد ثبت نشده است.',
  'detail.metadata.null': 'فیلد فراداده با مقدار null ثبت شده است.',
  'detail.batch.title': 'ارجاع دسته',
  'detail.batch.none': 'این رویداد عضو هیچ دسته‌ای نیست.',
  'detail.batch.unexpected': 'ساختار ارجاع دسته غیرمنتظره است.',
  'detail.field.batchId': 'شناسه دسته',
  'detail.field.batchSequence': 'شماره ترتیب در دسته',
  'detail.field.batchTotal': 'تعداد کل دسته',
  'detail.batch.open': 'مشاهده نتیجه کامل دسته',
  'detail.batch.noLink':
    'ارجاع معتبری برای این دسته ثبت نشده است؛ بنابراین پیوند دسته فعال نیست.',

  'batches.title': 'نتیجه دسته‌ها',
  'batches.description':
    'نتیجه محاسبه‌شده و فقط‌خواندنی دسته بر اساس رویدادهای ثبت‌شده و خطاهای دریافت.',
  'batches.formLabel': 'استعلام وضعیت دسته',
  'batches.producerLabel': 'شناسه تولیدکننده',
  'batches.batchLabel': 'شناسه دسته',
  'batches.producerRequired': 'شناسه تولیدکننده را وارد کنید.',
  'batches.producerInvalid':
    'شناسه تولیدکننده باید ۱ تا ۶۴ نویسه شامل حروف کوچک انگلیسی، رقم یا خط تیره باشد و با حرف یا رقم آغاز شود.',
  'batches.batchRequired': 'شناسه UUID دسته را وارد کنید.',
  'batches.batchInvalid':
    'شناسه دسته باید یک UUID استاندارد با حروف کوچک باشد.',
  'batches.submit': 'استعلام دسته',
  'batches.shareNote':
    'نتیجه این استعلام با نشانی (URL) قابل اشتراک‌گذاری است. وضعیت دسته در لحظه درخواست محاسبه می‌شود و فهرست کلی دسته‌ها وجود ندارد.',
  'batches.emptyTitle': 'استعلام یک دسته',
  'batches.emptyDescription':
    'شناسه تولیدکننده معتبر و UUID استاندارد دسته را وارد کنید تا نتیجه نهایی یا وضعیت پیشرفت آن نمایش داده شود.',
  'batches.invalidTitle': 'پارامترهای استعلام نامعتبر است',
  'batches.invalidMessage':
    'شناسه تولیدکننده یا دسته در نشانی استاندارد نیست؛ بنابراین درخواستی ارسال نشد. مقادیر بالا را اصلاح کنید.',
  'batches.loading': 'در حال محاسبه و دریافت نتیجه دسته…',
  'batches.notFoundTitle': 'دسته‌ای یافت نشد',
  'batches.notFoundDescription':
    'هیچ رویداد ثبت‌شده یا خطای دریافتی برای این تولیدکننده و شناسه دسته یافت نشد.',
  'batches.malformedTitle': 'پاسخ غیرمنتظره از سرویس',
  'batches.malformedMessage':
    'پاسخ دریافتی از API با ساختار استاندارد نتیجه دسته مطابقت ندارد و نمایش داده نشد.',
  'batches.errorTitle': 'دریافت نتیجه دسته ناموفق بود',
  'batches.unexpectedError':
    'هنگام دریافت نتیجه دسته خطای غیرمنتظره‌ای رخ داد.',

  'batch.identity.title': 'هویت و وضعیت دسته',
  'batch.identity.description':
    'محاسبه‌شده از روی رویدادهای ثبت‌شده و خطاهای انتساب‌یافته در دریافت.',
  'batch.status.IN_PROGRESS.description':
    'رویدادهای این دسته هنوز در حال دریافت هستند؛ دسته تکمیل نشده و موفقیتی تأیید نمی‌شود.',
  'batch.status.INCOMPLETE.description':
    'مهلت تکمیل دسته با وجود رویدادهای مفقود به پایان رسید؛ این دسته کامل یا موفق تلقی نمی‌شود.',
  'batch.status.COMPLETE.description':
    'تمام رویدادهای اعلام‌شده دریافت شدند؛ نتیجه نهایی در بخش زیر قطعی است.',
  'batch.status.INTEGRITY_ERROR.description':
    'به‌دلیل مغایرت و خطای یکپارچگی، نتیجه عادی قابل اعلام نیست. نتیجه نهایی تا رفع خطا مسدود شده است.',
  'batch.status.unknown':
    'این وضعیت برای نسخه فعلی کنسول شناخته‌شده نیست؛ هیچ تکمیل یا نتیجه‌ای استنباط نمی‌شود.',
  'batch.outcome.title': 'نتیجه نهایی دسته',
  'batch.outcome.integritySuppressed':
    'به‌دلیل خطاهای یکپارچگی زیر، نتیجه نهایی قابل اعلام نیست؛ این وضعیت به معنای در انتظار بودن یا موفقیت نیست.',
  'batch.outcome.notDefined':
    'برای دسته‌ای که هنوز در حال پردازش یا ناتمام است، نتیجه نهایی تعریف نمی‌شود.',
  'batch.outcome.unrecognized':
    'برای وضعیت ناشناخته، نتیجه نهایی نمایش داده نمی‌شود.',
  'batch.outcome.missing':
    'سرویس برای این دسته تکمیل‌شده، نتیجه نهایی را برنگرداند.',
  'batch.outcome.unexpected':
    'ساختار نتیجه نهایی بازگشتی از سرویس غیرمنتظره است.',
  'batch.outcome.label': 'نتیجه نهایی',
  'batch.counts.title': 'آمار اقلام دسته',
  'batch.counts.description':
    'تنها مجموع اعلام‌شده و تعداد مفقود می‌توانند مقدار null داشته باشند. هیچ آماری به‌صورت تخمینی ساخته نمی‌شود.',
  'batch.partitionLabel': 'توزیع وضعیت اقلام دسته',
  'batch.count.declaredTotal': 'مجموع اعلام‌شده',
  'batch.count.observedCount': 'مشاهده‌شده',
  'batch.count.succeededCount': 'موفق',
  'batch.count.failedCount': 'ناموفق',
  'batch.count.missingCount': 'مفقود',
  'batch.integrity.title': 'مغایرت‌ها و خطاهای یکپارچگی',
  'batch.integrity.description':
    'تمام موارد گزارش‌شده به ترتیب دریافت از سرویس نمایش داده می‌شوند؛ محتوای خام خطاها و هش‌ها هرگز نمایش داده نمی‌شوند.',
  'batch.integrity.none': 'هیچ خطای یکپارچگی گزارش نشده است.',
  'batch.integrity.unrecognized': 'خطای یکپارچگی ناشناخته',
  'batch.integrity.unrecognizedCode': '{code} (ناشناخته)',
  'batch.integrity.count': 'تعداد:',
  'batch.timestamps.title': 'بازه زمانی اقلام',
  'batch.timestamps.description':
    'اولین و آخرین زمان رخداد و ثبت بر اساس اقلام ذخیره‌شده.',
  'batch.timestamps.firstOccurredAt': 'اولین رخداد',
  'batch.timestamps.lastOccurredAt': 'آخرین رخداد',
  'batch.timestamps.firstReceivedAt': 'اولین ثبت در سرور',
  'batch.timestamps.lastReceivedAt': 'آخرین ثبت در سرور',
  'batch.warnings.title':
    'ناسازگاری داده‌های بازگشتی با قرارداد سرویس',
  'batch.warnings.note':
    'مقادیر دقیقاً مطابق پاسخ سرویس نمایش داده می‌شوند و کنسول آن‌ها را بازمحاسبه نمی‌کند.',
  'batch.warning.countsShape':
    'آمارهای مشاهده‌شده، موفق و ناموفق همگی اعداد صحیح غیرتهی نیستند.',
  'batch.warning.countsSum':
    'مجموع اقلام موفق و ناموفق با تعداد مشاهده‌شده برابر نیست.',
  'batch.warning.nonFinalDeclared':
    'دسته غیرنهایی باید مجموع اعلام‌شده داشته باشد.',
  'batch.warning.nonFinalMissing':
    'دسته غیرنهایی باید حداقل یک مورد مفقود گزارش کند.',
  'batch.warning.nonFinalOutcome':
    'نتیجه نهایی پیش از تکمیل دسته بازگردانده شده است.',
  'batch.warning.issuesWithoutStatus':
    'خطاهای یکپارچگی بدون وضعیت INTEGRITY_ERROR گزارش شده‌اند.',
  'batch.warning.completeDeclared':
    'دسته تکمیل‌شده باید مجموع اعلام‌شده داشته باشد.',
  'batch.warning.completeMissing':
    'دسته تکمیل‌شده باید تعداد مفقود برابر با صفر داشته باشد.',
  'batch.warning.completeOutcome':
    'دسته تکمیل‌شده باید نتیجه نهایی را برگرداند.',
  'batch.warning.integrityOutcome':
    'دسته دارای خطای یکپارچگی نباید نتیجه نهایی عادی برگرداند.',
  'batch.warning.integrityIssues':
    'دسته دارای خطای یکپارچگی باید حداقل یک مورد خطا گزارش کند.',

  'notFound.title': 'صفحه یافت نشد',
  'notFound.description': 'نشانی درخواستی در کنسول وجود ندارد.',
  'notFound.emptyTitle': 'موردی در این نشانی نیست',
  'notFound.emptyDescription':
    'صفحه‌ای که به دنبال آن بودید بخشی از کنسول حسابرسی نیست.',
  'notFound.link': 'بازگشت به رویدادهای حسابرسی',
};
