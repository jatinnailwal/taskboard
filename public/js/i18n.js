// Interface language. English is written into the pages; for Arabic this script swaps visible
// text for its translation as the page draws, flips the layout to right-to-left and shows dates in Arabic.
// User content is never translated: mark it with translate="no".
(function () {
  'use strict';
  const KEY = 'tb_lang';
  let lang = 'en';
  try { lang = localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en'; } catch (_) {}
  window.TB_I18N = {
    lang,
    set(l) {
      const next = l === 'ar' ? 'ar' : 'en';
      try { localStorage.setItem(KEY, next); } catch (_) {}
      if (next !== lang) location.reload();
    },
    t(s) { return lang === 'ar' ? (tr(String(s)) ?? s) : s; },
  };
  if (lang !== 'ar') return;

  const html = document.documentElement;
  html.lang = 'ar';
  html.dir = 'rtl';
  const LOCALE = 'ar-u-nu-latn';
  for (const fn of ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString']) {
    const orig = Date.prototype[fn];
    Date.prototype[fn] = function (l, o) { return orig.call(this, l === undefined || /^en/.test(String(l)) ? LOCALE : l, o); };
  }

  const AR = {
    // board and columns
    'Board': 'اللوحة', 'Table': 'جدول', 'Timeline': 'الجدول الزمني', 'Focus': 'التركيز', 'Ideas': 'الأفكار', 'Insights': 'المؤشرات', 'Views': 'طرق العرض',
    'To sort': 'للفرز', 'Not started': 'لم تبدأ', 'In progress': 'قيد التنفيذ', 'Pending / waiting': 'معلّقة / بالانتظار', 'On hold': 'متوقفة مؤقتًا', 'Completed': 'مكتملة', 'Dropped': 'ملغاة',
    'Critical': 'حرجة', 'High': 'عالية', 'Medium': 'متوسطة', 'Low': 'منخفضة', 'No priority': 'بلا أولوية', 'Priority': 'الأولوية', 'Priority…': 'الأولوية…',
    "Doesn't repeat": 'لا تتكرر', 'Every day': 'كل يوم', 'Every weekday (Mon–Fri)': 'كل يوم عمل (الاثنين–الجمعة)', 'Every week': 'كل أسبوع', 'Every month': 'كل شهر',
    'Daily': 'يومي', 'Weekdays': 'أيام العمل', 'Weekly': 'أسبوعي', 'Monthly': 'شهري',
    'Overdue': 'متأخرة', 'Due today': 'مستحقة اليوم', 'Due in 7 days': 'مستحقة خلال 7 أيام', 'Completed this month': 'اكتملت هذا الشهر', 'Loading': 'جارٍ التحميل',
    'All boards': 'كل اللوحات', '‹ All boards': '› كل اللوحات', 'Weekly update': 'التحديث الأسبوعي', 'Copy summary': 'نسخ الملخص', 'Settings': 'الإعدادات', 'New card': 'بطاقة جديدة',
    'Add': 'إضافة', 'Paste notes': 'لصق ملاحظات', 'Quick add a card': 'إضافة بطاقة سريعة',
    'Add a card: chase Legal on the contract fri p1 @me': 'أضف بطاقة: متابعة الشؤون القانونية بشأن العقد الخميس p1 @me',
    'Search cards': 'البحث في البطاقات', 'All areas': 'كل المجالات', 'All priorities': 'كل الأولويات', 'All epics': 'كل المهام الرئيسية', 'Everyone': 'الجميع', 'My cards': 'بطاقاتي', 'No owner': 'بلا مسؤول',
    'Filter by area': 'تصفية حسب المجال', 'Filter by priority': 'تصفية حسب الأولوية', 'Filter by epic': 'تصفية حسب المهمة الرئيسية', 'Filter by owner': 'تصفية حسب المسؤول',
    'Idle': 'خاملة', 'No next action': 'بلا خطوة تالية', 'Clear filters': 'مسح عوامل التصفية', '/ to search · N for a new card': '/ للبحث · N لبطاقة جديدة',
    'Drop cards here': 'أفلت البطاقات هنا', 'Add card': 'إضافة بطاقة', 'Add to column': 'إضافة إلى العمود', 'Show more': 'عرض المزيد', 'Show all': 'عرض الكل', 'Show': 'عرض',
    'Epic': 'مهمة رئيسية', 'Task': 'مهمة', 'Sub-tasks': 'المهام الفرعية', 'No sub-tasks yet': 'لا توجد مهام فرعية بعد', 'Epic progress': 'تقدم المهمة الرئيسية',
    'Your account, people and backups': 'حسابك والأشخاص والنسخ الاحتياطية',
    // card drawer
    'Card details': 'تفاصيل البطاقة', 'Title': 'العنوان', 'Card title': 'عنوان البطاقة', 'Task title': 'عنوان المهمة', 'Column': 'العمود', 'Type': 'النوع', 'Area': 'المجال', 'Owner': 'المسؤول', 'Nobody yet': 'لا أحد بعد',
    'Repeat': 'التكرار', 'Start date': 'تاريخ البدء', 'Due date': 'تاريخ الاستحقاق', 'Due': 'الاستحقاق', 'Waiting on': 'بانتظار', 'Who or what, if anything': 'من أو ماذا، إن وُجد',
    'Remind me on': 'ذكّرني في', "listed in that day's reminders": 'تظهر في تذكيرات ذلك اليوم', 'Next action': 'الخطوة التالية', 'Add next action': 'أضف الخطوة التالية', 'Notes': 'ملاحظات', 'Checklist': 'قائمة التحقق',
    'Add a step': 'أضف خطوة', 'New step': 'خطوة جديدة', 'Remove step': 'إزالة الخطوة', 'No steps yet. Break the card into small steps you can tick off.': 'لا توجد خطوات بعد. قسّم البطاقة إلى خطوات صغيرة يمكنك إنجازها.',
    'Comment': 'تعليق', 'What happened, or an update': 'ماذا حدث، أو تحديث', 'What happened?': 'ماذا حدث؟', 'What was the outcome?': 'ما النتيجة؟', 'History': 'السجل', 'No history yet.': 'لا يوجد سجل بعد.',
    'Save': 'حفظ', 'Cancel': 'إلغاء', 'Close': 'إغلاق', 'Delete': 'حذف', 'Edit': 'تعديل', 'Undo': 'تراجع', 'Remove': 'إزالة', 'Clear': 'مسح', 'Skip': 'تخطٍّ', 'Stop': 'إيقاف', 'Open': 'فتح', 'Update': 'تحديث', 'Details': 'التفاصيل', 'Done': 'تم',
    'Mark complete': 'وضع علامة مكتملة', 'Complete': 'إكمال', 'Move card': 'نقل البطاقة', 'Move to…': 'نقل إلى…', 'Clear due date': 'مسح تاريخ الاستحقاق', 'Due date…': 'تاريخ الاستحقاق…',
    'Today': 'اليوم', 'Tomorrow': 'غدًا', 'In a week': 'بعد أسبوع', 'Next Monday': 'الاثنين القادم', '+1 week': '+أسبوع',
    'Set a due date first': 'حدّد تاريخ الاستحقاق أولًا', 'Give the card a due date first': 'أعطِ البطاقة تاريخ استحقاق أولًا', 'On due date': 'في تاريخ الاستحقاق', 'Day before due': 'قبل الاستحقاق بيوم',
    'This card repeats': 'هذه البطاقة متكررة', 'Draft a reminder to them': 'صياغة رسالة تذكير لهم', 'Reminder': 'تذكير', 'edit it, then copy it into email or chat': 'عدّلها ثم انسخها إلى البريد أو المحادثة', 'Copy': 'نسخ',
    'Epic · groups sub-tasks': 'مهمة رئيسية · تجمع المهام الفرعية', 'No epic': 'بلا مهمة رئيسية', 'Not in an epic': 'ليست ضمن مهمة رئيسية', 'Epic…': 'المهمة الرئيسية…', 'A new epic': 'مهمة رئيسية جديدة',
    'New sub-task': 'مهمة فرعية جديدة', 'Add a sub-task and press Enter': 'أضف مهمة فرعية واضغط Enter', 'Sub-task added': 'تمت إضافة المهمة الفرعية', 'Or move an existing card into this epic': 'أو انقل بطاقة موجودة إلى هذه المهمة الرئيسية',
    'Choose a card…': 'اختر بطاقة…', 'Moved into this epic': 'نُقلت إلى هذه المهمة الرئيسية', 'Has sub-tasks, so it stays an epic.': 'لديها مهام فرعية، لذلك تبقى مهمة رئيسية.',
    'Make a task': 'تحويل إلى مهمة', 'Card deleted': 'حُذفت البطاقة', "Couldn't save that change. Please try again.": 'تعذّر حفظ هذا التغيير. حاول مرة أخرى.',
    'Add this due date to your calendar (.ics)': 'أضف تاريخ الاستحقاق إلى تقويمك (.ics)', 'Calendar file saved. Open it to add the dates to your calendar.': 'حُفظ ملف التقويم. افتحه لإضافة التواريخ إلى تقويمك.',
    'e.g. Email the client the first draft': 'مثال: إرسال المسودة الأولى للعميل بالبريد', 'e.g. Book a call with the supplier': 'مثال: حجز مكالمة مع المورّد', 'e.g. Finished the first version, now waiting on feedback': 'مثال: أنهيت النسخة الأولى وبانتظار الملاحظات',
    // table, timeline, focus, insights
    'Bulk edit': 'تعديل جماعي', 'Select all shown cards': 'تحديد كل البطاقات المعروضة', 'Clear selection': 'إلغاء التحديد', 'Set priority of selected': 'تعيين أولوية المحدد', 'Set due date of selected': 'تعيين تاريخ استحقاق المحدد',
    'Move selected to': 'نقل المحدد إلى', 'Move selected into epic': 'نقل المحدد إلى مهمة رئيسية', 'No cards match.': 'لا توجد بطاقات مطابقة.', 'Group by': 'التجميع حسب',
    'Cards scheduled': 'البطاقات المجدولة', 'Not scheduled': 'غير مجدولة', 'Week of': 'أسبوع', 'No cards have dates in this window. Give cards a start or due date and they appear here.': 'لا توجد بطاقات بتواريخ في هذه الفترة. أضف تاريخ بدء أو استحقاق لتظهر هنا.',
    'Weekly review': 'المراجعة الأسبوعية', 'Start weekly review': 'بدء المراجعة الأسبوعية', 'End review': 'إنهاء المراجعة', 'Review complete.': 'اكتملت المراجعة.', 'Reviews need the saved board.': 'تحتاج المراجعات إلى اللوحة المحفوظة.',
    'Still on track · Next': 'ما زالت على المسار · التالي', 'What changed since last week?': 'ما الذي تغيّر منذ الأسبوع الماضي؟', 'Your last comment': 'آخر تعليق لك', 'Earlier status': 'الحالة السابقة',
    'No active tasks. Move something into Not started or In progress.': 'لا توجد مهام نشطة. انقل شيئًا إلى لم تبدأ أو قيد التنفيذ.', 'No open tasks.': 'لا توجد مهام مفتوحة.', 'No open card has a due date yet.': 'لا توجد بطاقة مفتوحة بتاريخ استحقاق بعد.',
    'No open epics. Turn a big card into an epic from its details.': 'لا توجد مهام رئيسية مفتوحة. حوّل بطاقة كبيرة إلى مهمة رئيسية من تفاصيلها.', 'Nothing here.': 'لا شيء هنا.', 'Nothing yet.': 'لا شيء بعد.', 'Nothing': 'لا شيء', 'None': 'لا شيء',
    'Due dates': 'تواريخ الاستحقاق', 'Reminders': 'التذكيرات', 'Cards with a reminder date show up here on that day.': 'تظهر هنا البطاقات التي لها تاريخ تذكير في ذلك اليوم.',
    'Activity': 'النشاط', 'Everything': 'كل شيء', 'Column moves': 'تنقلات الأعمدة', 'Comments only': 'التعليقات فقط', 'Priority changes': 'تغييرات الأولوية', 'Reviews': 'المراجعات',
    'Open tasks by column': 'المهام المفتوحة حسب العمود', 'Open tasks by area': 'المهام المفتوحة حسب المجال', 'Open tasks by priority': 'المهام المفتوحة حسب الأولوية', 'Where work is sitting': 'أين يتوقف العمل',
    'Started and finished each week': 'ما بدأ وما انتهى كل أسبوع', 'Started, last 4 weeks': 'بدأت، آخر 4 أسابيع', 'Finished, last 4 weeks': 'انتهت، آخر 4 أسابيع', 'Dropped, last 4 weeks': 'أُلغيت، آخر 4 أسابيع',
    'Median days, start to finish': 'الوسيط بالأيام من البدء حتى الانتهاء', 'Days each active task has been in its current column.': 'عدد الأيام التي قضتها كل مهمة نشطة في عمودها الحالي.',
    'Nothing has sat in a column for more than a day.': 'لم تبقَ أي بطاقة في عمود أكثر من يوم.', 'In progress now vs your limit': 'قيد التنفيذ الآن مقارنة بحدّك', 'Missing a next action': 'بلا خطوة تالية',
    'Board summary': 'ملخص اللوحة', 'Board columns': 'أعمدة اللوحة', 'Summary copied.': 'نُسخ الملخص.',
    // ideas
    'Idea wall': 'حائط الأفكار', 'Sketch': 'رسم', 'Sketch pad. Draw with a mouse, finger or stylus.': 'لوحة رسم. ارسم بالفأرة أو بإصبعك أو بالقلم.', 'Eraser': 'ممحاة', 'Clear pad': 'مسح اللوحة', 'Post idea': 'نشر الفكرة',
    'A few words for the idea': 'بضع كلمات عن الفكرة', "What's the idea, what problem does it solve, first thoughts…": 'ما الفكرة، وما المشكلة التي تحلها، وأولى الأفكار…',
    'Your sketch and notes stay here until you post them.': 'يبقى رسمك وملاحظاتك هنا حتى تنشرها.', 'Draw or write something first': 'ارسم أو اكتب شيئًا أولًا', 'Idea posted to the wall': 'نُشرت الفكرة على الحائط',
    'Suggest tasks': 'اقتراح مهام', 'Suggested tasks': 'المهام المقترحة', 'Add this task': 'إضافة هذه المهمة', 'Add to board': 'إضافة إلى اللوحة', 'Edit idea': 'تعديل الفكرة', 'Delete idea': 'حذف الفكرة', 'Idea deleted': 'حُذفت الفكرة',
    'Open sketch': 'فتح الرسم', 'View the idea': 'عرض الفكرة', 'Created from an idea.': 'أُنشئت من فكرة.', 'This card will be linked to its idea on the Ideas tab.': 'سترتبط هذه البطاقة بفكرتها في تبويب الأفكار.',
    // settings and rules
    'Board rules': 'قواعد اللوحة', 'Automation rules': 'قواعد الأتمتة', 'In-progress limit': 'حد قيد التنفيذ', 'Flag a card as idle after': 'اعتبر البطاقة خاملة بعد', 'Settings saved': 'حُفظت الإعدادات',
    "Rules run when you move a card. Everything a rule changes shows in the card's history, marked “Rule”.": 'تعمل القواعد عند نقل بطاقة. كل ما تغيّره القاعدة يظهر في سجل البطاقة بعلامة «قاعدة».',
    // quick add, paste notes, weekly update, menu
    'Plain card': 'بطاقة عادية', 'Add a few words for the card title.': 'أضف بضع كلمات لعنوان البطاقة.', "Saving isn't available in this view.": 'الحفظ غير متاح في هذا العرض.',
    'Turn notes into cards': 'تحويل الملاحظات إلى بطاقات', 'Find the cards': 'استخراج البطاقات', 'Photo of notes (optional)': 'صورة الملاحظات (اختياري)', 'Add cards': 'إضافة البطاقات',
    "Untick any you don't want, fix anything that's off, then add them to To sort.": 'ألغِ تحديد ما لا تريده، وصحّح أي خطأ، ثم أضفها إلى للفرز.',
    'Built from what moved on this board in the last 7 days. Edit it, then copy it into an email or chat.': 'مبني على ما تحرك في هذه اللوحة خلال آخر 7 أيام. عدّله ثم انسخه إلى بريد أو محادثة.',
    'Only my cards': 'بطاقاتي فقط', 'Polish with Claude': 'تحسين الصياغة بالذكاء الاصطناعي', 'Copied.': 'تم النسخ.', 'Check it before sending.': 'راجعه قبل الإرسال.',
    'People': 'الأشخاص', 'Invite people': 'دعوة أشخاص', 'Ask a workspace admin to invite people.': 'اطلب من مسؤول مساحة العمل دعوة الأشخاص.', 'This board': 'هذه اللوحة',
    'Download a backup': 'تنزيل نسخة احتياطية', 'Restore from a backup': 'الاستعادة من نسخة احتياطية', 'Invite link': 'رابط الدعوة', 'Copy link': 'نسخ الرابط', 'Invite link copied.': 'نُسخ رابط الدعوة.',
    'Backup downloaded.': 'نُزّلت النسخة الاحتياطية.', "That file isn't a board backup.": 'هذا الملف ليس نسخة احتياطية للوحة.', 'Language': 'اللغة',
    '(you)': '(أنت)', 'owner': 'مالك', 'admin': 'مسؤول', 'member': 'عضو', 'viewer': 'مشاهد', 'you': 'أنت',
    'You can view this board but can\'t change it.': 'يمكنك عرض هذه اللوحة دون تعديلها.', 'This board couldn\'t load. Reload the page to try again.': 'تعذّر تحميل اللوحة. أعد تحميل الصفحة للمحاولة مجددًا.',
    'The board stopped syncing. Reload the page to reconnect.': 'توقفت مزامنة اللوحة. أعد تحميل الصفحة لإعادة الاتصال.',
    // home and sign-in
    'Sign in': 'تسجيل الدخول', 'Create account': 'إنشاء حساب', 'Create your account': 'أنشئ حسابك', 'Create the first account': 'أنشئ الحساب الأول', 'Sign in or create an account': 'سجّل الدخول أو أنشئ حسابًا',
    'Your name': 'اسمك', 'Work email': 'بريد العمل', 'Password': 'كلمة المرور', 'At least 8 characters.': '8 أحرف على الأقل.', 'Team or company name': 'اسم الفريق أو الشركة', 'optional': 'اختياري',
    'e.g. Data & Analytics': 'مثال: البيانات والتحليلات', 'Create account and join': 'إنشاء حساب والانضمام',
    'New here? Ask a teammate for an invite link.': 'جديد هنا؟ اطلب رابط دعوة من أحد زملائك.', 'Forgot your password? Ask the person who runs this app to reset it.': 'نسيت كلمة المرور؟ اطلب من مشغّل التطبيق إعادة تعيينها.',
    "Set up your team's board": 'جهّز لوحة فريقك', "Your team's work, in one place": 'عمل فريقك في مكان واحد',
    'Plan, track and finish work together, with a board that keeps itself tidy.': 'خططوا وتابعوا وأنجزوا العمل معًا، بلوحة تحافظ على ترتيبها.',
    "You've been invited to a shared board. Create an account, or sign in if you already have one.": 'تمت دعوتك إلى لوحة مشتركة. أنشئ حسابًا أو سجّل الدخول إن كان لديك حساب.',
    'Type a task the way you\'d say it: "chase Legal on the contract fri p1 @sara".': 'اكتب المهمة كما تقولها: «متابعة القانونية بشأن العقد الخميس p1 @sara».',
    'Paste meeting notes and get cards back, ready to assign.': 'الصق ملاحظات الاجتماع واحصل على بطاقات جاهزة للإسناد.',
    'Board, Table, Timeline and Focus views, updated live for everyone.': 'طرق عرض اللوحة والجدول والجدول الزمني والتركيز، محدّثة مباشرة للجميع.',
    'A weekly update written from what actually moved.': 'تحديث أسبوعي مكتوب مما تحرك فعلًا.',
    "You'll be the owner. You can invite your team next.": 'ستكون المالك، ويمكنك دعوة فريقك بعد ذلك.',
    'Your workspace': 'مساحة عملك', 'Workspace': 'مساحة العمل', 'Rename workspace': 'إعادة تسمية مساحة العمل', '+ New board': '+ لوحة جديدة', 'New board': 'لوحة جديدة', 'Board settings': 'إعدادات اللوحة',
    'Board name': 'اسم اللوحة', 'e.g. Q1 delivery': 'مثال: تسليمات الربع الأول', 'Start with': 'ابدأ بـ', 'Team areas': 'مجالات الفريق', 'Personal areas': 'مجالات شخصية',
    'Planning, Delivery, Ops, People, Admin': 'التخطيط، التسليم، العمليات، الأشخاص، الإدارة', 'Work, Personal, Learning, Home, Admin': 'العمل، شخصي، التعلم، المنزل، الإدارة',
    'Import from Trello or Jira': 'استيراد من Trello أو Jira', 'Export file': 'ملف التصدير', 'You can rename areas later.': 'يمكنك إعادة تسمية المجالات لاحقًا.', 'Create board': 'إنشاء اللوحة',
    'Areas': 'المجالات', 'Area name': 'اسم المجال', '+ Add an area': '+ إضافة مجال', 'Delete board': 'حذف اللوحة', 'Click again to delete': 'انقر مرة أخرى للحذف', 'Board deleted': 'حُذفت اللوحة',
    'Your account': 'حسابك', 'Name': 'الاسم', 'Email': 'البريد الإلكتروني', 'Current password': 'كلمة المرور الحالية', 'New password': 'كلمة المرور الجديدة', 'only to change it': 'فقط لتغييرها', 'Saved': 'تم الحفظ',
    'Morning email on work days, when cards need me': 'بريد صباحي في أيام العمل عندما تحتاجني البطاقات', 'Send it at': 'أرسله الساعة', 'Email me when someone gives me a card': 'راسلني عندما يسند إليّ أحدهم بطاقة',
    "Email isn't set up on this server yet, so morning emails and alerts are off. Whoever runs the app can turn them on by adding an email service.": 'لم يُعدّ البريد على هذا الخادم بعد، لذا فالبريد الصباحي والتنبيهات متوقفة. يمكن لمشغّل التطبيق تفعيلها بإضافة خدمة بريد.',
    'Leave': 'مغادرة', 'Make admin': 'تعيين مسؤولًا', 'Make member': 'تعيين عضوًا', 'Sign out of Taskboard': 'تسجيل الخروج',
    'Send updates to Teams or Slack': 'إرسال التحديثات إلى Teams أو Slack', 'Every change': 'كل تغيير', 'New and finished cards only': 'البطاقات الجديدة والمنتهية فقط', 'Send a test': 'إرسال رسالة تجريبية',
    'Add cards from email or other apps': 'إضافة بطاقات من البريد أو تطبيقات أخرى', 'Create an address': 'إنشاء عنوان', 'Make a new address': 'إنشاء عنوان جديد', 'Turn off': 'إيقاف', 'An address is active.': 'يوجد عنوان مفعّل.',
    'Loading connections…': 'جارٍ تحميل الاتصالات…', 'Webhook address': 'عنوان الـ Webhook', 'Which updates': 'أي التحديثات', 'Card intake address': 'عنوان استقبال البطاقات',
    "You're not in a workspace yet": 'لست في مساحة عمل بعد', 'Ask a teammate for an invite link.': 'اطلب رابط دعوة من أحد زملائك.', "This invite link doesn't work": 'رابط الدعوة هذا لا يعمل', 'Go to sign in': 'الذهاب إلى تسجيل الدخول',
    'Invite link copied': 'نُسخ رابط الدعوة', 'That board was deleted.': 'حُذفت تلك اللوحة.', 'Weekend days': 'أيام العطلة', 'Saturday and Sunday': 'السبت والأحد', 'Friday and Saturday': 'الجمعة والسبت', 'Friday only': 'الجمعة فقط', 'Sunday only': 'الأحد فقط',
    'Workspace settings': 'إعدادات مساحة العمل', 'More actions': 'إجراءات أخرى', 'New card with all details': 'بطاقة جديدة بكل التفاصيل', 'Switch board': 'تبديل اللوحة', 'Filters': 'عوامل التصفية',
    'Description': 'الوصف', 'Background, links, what done looks like': 'الخلفية والروابط وكيف يبدو الإنجاز', 'Conversation': 'المحادثة', "Write a comment or an update. It's saved with the card.": 'اكتب تعليقًا أو تحديثًا. يُحفظ مع البطاقة.',
    'Anything to note as you add it (optional)': 'أي ملاحظة عند الإضافة (اختياري)', 'Card properties': 'خصائص البطاقة', 'Add to my calendar (.ics)': 'أضف إلى تقويمي (.ics)', 'Quick actions': 'إجراءات سريعة',
    'Move to': 'نقل إلى', 'Open details': 'فتح التفاصيل', 'Nobody': 'لا أحد', 'Description updated': 'تم تحديث الوصف', 'edit, then copy into email or chat': 'عدّلها ثم انسخها إلى البريد أو المحادثة', 'Files': 'الملفات', 'Add files': 'إضافة ملفات', 'or drop them here, or paste a screenshot': 'أو أفلتها هنا، أو الصق لقطة شاشة', 'Save the card first, then add files.': 'احفظ البطاقة أولًا، ثم أضف الملفات.', 'No files yet.': 'لا توجد ملفات بعد.', 'Click again to remove': 'انقر مرة أخرى للإزالة', 'Download': 'تنزيل', 'The upload failed.': 'فشل الرفع.', 'file storage': 'مساحة الملفات', 'Admin': 'الإدارة', 'Can edit': 'يمكنه التعديل', 'Can only view': 'للعرض فقط', 'Owner': 'المالك', 'Role changed': 'تم تغيير الدور',
    'people who can edit': 'أشخاص يمكنهم التعديل', 'view-only people': 'أشخاص للعرض فقط', 'boards': 'لوحات', 'AI requests this month': 'طلبات الذكاء الاصطناعي هذا الشهر', 'AI allowance': 'حصة الذكاء الاصطناعي',
    'Invite links': 'روابط الدعوة', 'No invite links are active.': 'لا توجد روابط دعوة مفعّلة.', 'Set-up': 'الإعداد', 'Activity log': 'سجل النشاط', 'When': 'متى', 'Who': 'من', 'What': 'ماذا',
    'Download the log (CSV)': 'تنزيل السجل (CSV)', 'AI allowance saved': 'حُفظت حصة الذكاء الاصطناعي', 'or': 'أو', 'View only': 'للعرض فقط',
    'What invited people can do': 'ما يمكن للمدعوين فعله', 'English': 'English', 'العربية': 'العربية',
    // the bell, @mentions, since your last visit
    'For you': 'لك', 'Nothing yet. When someone gives you a card, comments on one of yours or mentions you with @, it shows here.': 'لا شيء بعد. عندما يسند إليك أحدهم بطاقة أو يعلّق على إحدى بطاقاتك أو يذكرك بـ @، يظهر ذلك هنا.',
    'That card has been deleted': 'حُذفت تلك البطاقة', 'Teammates': 'زملاء الفريق', 'Since you were last here': 'منذ زيارتك الأخيرة', 'See what changed': 'اعرض ما تغيّر', 'Dismiss': 'إخفاء',
    'What changed': 'ما الذي تغيّر', 'A card': 'بطاقة', 'Just now': 'الآن', 'Yesterday': 'أمس',
    // keyboard shortcuts and appearance
    'Keyboard shortcuts': 'اختصارات لوحة المفاتيح', 'Add a card': 'إضافة بطاقة', 'Board, Table, Timeline, Focus, Ideas, Insights': 'اللوحة، الجدول، الخط الزمني، التركيز، الأفكار، الرؤى',
    'Open the selected card': 'فتح البطاقة المحددة', 'Close a card or dialog': 'إغلاق بطاقة أو نافذة', 'Mention a teammate in a comment': 'ذكر زميل في تعليق', 'Show this list': 'عرض هذه القائمة', 'to': 'إلى',
    'Appearance': 'المظهر', 'Match my device': 'مثل جهازي', 'Light': 'فاتح', 'Dark': 'داكن',
    'This board is empty. Type your first card in the box above, like “Send the report fri p1”, and press Enter.': 'هذه اللوحة فارغة. اكتب أول بطاقة في المربع أعلاه، مثل “Send the report fri p1”، واضغط Enter.',
    // home page: your work and getting started
    'Your work': 'عملك', 'Waiting on others': 'بانتظار الآخرين', 'Due in the next 7 days': 'مستحقة خلال 7 أيام', 'Mark all as read': 'تعليم الكل كمقروء',
    'No open cards are given to you right now.': 'لا توجد بطاقات مفتوحة مسندة إليك الآن.', 'Getting started': 'البداية', 'Add your first card': 'أضف أول بطاقة',
    'Open a board and type a card in the box at the top.': 'افتح لوحة واكتب بطاقة في المربع في الأعلى.', 'Move a card to another column': 'انقل بطاقة إلى عمود آخر',
    'Drag it, or open it and change its column.': 'اسحبها، أو افتحها وغيّر عمودها.', 'Invite a teammate': 'ادعُ زميلًا', 'Use “Invite people” at the bottom of this page.': 'استخدم “دعوة أشخاص” أسفل هذه الصفحة.',
    'Try the example board': 'جرّب اللوحة التجريبية', 'Open the example board': 'افتح اللوحة التجريبية', 'Hide this': 'إخفاء هذا', 'Example board': 'لوحة تجريبية',
    "The example board has cards that show how everything works. Delete it when you're done.": 'تحتوي اللوحة التجريبية على بطاقات توضح كيف يعمل كل شيء. احذفها عندما تنتهي.',
    "Cards that show how everything works. Delete it when you're done.": 'بطاقات توضح كيف يعمل كل شيء. احذفها عندما تنتهي.',
    // forgotten password
    'Forgot your password?': 'نسيت كلمة المرور؟', 'Reset your password': 'إعادة تعيين كلمة المرور', "Enter the email you sign in with. We'll send you a link to choose a new password.": 'أدخل البريد الذي تسجّل الدخول به. سنرسل إليك رابطًا لاختيار كلمة مرور جديدة.',
    'Email me a link': 'أرسل لي رابطًا', 'Back to sign in': 'العودة إلى تسجيل الدخول', 'Check your email': 'تحقق من بريدك',
    "If there's an account for that email, we've sent it a link to choose a new password. The link works for one hour.": 'إن كان هناك حساب بهذا البريد، فقد أرسلنا إليه رابطًا لاختيار كلمة مرور جديدة. يعمل الرابط لمدة ساعة.',
    'Nothing there after a few minutes? Check your spam folder.': 'لم يصل شيء بعد بضع دقائق؟ تحقق من مجلد الرسائل غير المرغوب فيها.',
    "This link doesn't work": 'هذا الرابط لا يعمل', 'Choose a new password': 'اختر كلمة مرور جديدة', 'Type it again': 'اكتبها مرة أخرى',
    'At least 8 characters. This signs you out on your other devices.': '8 أحرف على الأقل. سيؤدي هذا إلى تسجيل خروجك من أجهزتك الأخرى.', 'Save and sign in': 'الحفظ وتسجيل الدخول',
    "The two passwords don't match.": 'كلمتا المرور غير متطابقتين.',
    // Slack direct messages
    // search, signed-in devices
    'Search cards on all boards': 'ابحث في البطاقات على كل اللوحات', 'No cards match. Try fewer or different words.': 'لا توجد بطاقات مطابقة. جرّب كلمات أقل أو مختلفة.',
    'Signed-in devices': 'الأجهزة المسجّل دخولها', 'This device': 'هذا الجهاز', 'Last used': 'آخر استخدام', 'Work account': 'حساب العمل', 'Sign out': 'تسجيل الخروج',
    'Sign out everywhere else': 'تسجيل الخروج من كل الأجهزة الأخرى', 'Unknown device': 'جهاز غير معروف', 'Loading…': 'جارٍ التحميل…',
    'Slack': 'Slack', 'Send me a Slack message for everything in my bell': 'أرسل لي رسالة في Slack عن كل ما يظهر في الجرس',
    "Messages come from your team's app in Slack and go to the Slack account with the same email as here.": 'تصل الرسائل من تطبيق فريقك في Slack إلى حساب Slack الذي يحمل البريد نفسه المستخدم هنا.',
    'Send me a test message': 'أرسل لي رسالة تجريبية', 'Sent. Check Slack.': 'أُرسلت. تحقق من Slack.', 'Sending…': 'جارٍ الإرسال…', 'Slack direct messages:': 'رسائل Slack المباشرة:',
    // Ask about this board
    'Ask about this board': 'اسأل عن هذه اللوحة', 'New conversation': 'محادثة جديدة', 'Ask': 'اسأل', 'Your question': 'سؤالك',
    'Ask about cards, people or history': 'اسأل عن البطاقات أو الأشخاص أو السجل',
    "Answers come from this board's cards, comments and history. Check anything important.": 'تأتي الإجابات من بطاقات هذه اللوحة وتعليقاتها وسجلها. تحقّق من أي أمر مهم.',
    'Ask in your own words, or try one of these:': 'اسأل بكلماتك، أو جرّب أحد هذه الأسئلة:',
    'What is overdue?': 'ما الذي تأخر موعده؟', 'What changed this week?': 'ما الذي تغيّر هذا الأسبوع؟', 'What is everyone working on?': 'على ماذا يعمل كل شخص؟',
    'What are we waiting on, and from whom?': 'ماذا ننتظر، وممّن؟', 'Which cards have no next step?': 'ما البطاقات التي ليس لها خطوة تالية؟',
    'Looking through the board…': 'جارٍ البحث في اللوحة…', 'Something went wrong. Try again.': 'حدث خطأ ما. حاول مرة أخرى.',
    'Ask a question about this board': 'اطرح سؤالاً عن هذه اللوحة', 'Type a question.': 'اكتب سؤالاً.',
    "AI isn't set up on this server, so here are the cards that match your words.": 'الذكاء الاصطناعي غير مُعدّ على هذا الخادم، لذا إليك البطاقات المطابقة لكلماتك.',
    "AI isn't set up on this server, and no card matches your words.": 'الذكاء الاصطناعي غير مُعدّ على هذا الخادم، ولا توجد بطاقة تطابق كلماتك.',
  };

  const PATTERNS = [
    [/^In progress · limit (\d+)$/, 'قيد التنفيذ · الحد $1'],
    [/^Idle (\d+)\+ days$/, 'خاملة $1+ يوم'],
    [/^Overdue (\d+)d$/, 'متأخرة $1 ي'],
    [/^(\d+) min ago$/, 'قبل $1 دقيقة'],
    [/^(\d+) h ago$/, 'قبل $1 ساعة'],
    [/^(\d+) days ago$/, 'قبل $1 يوم'],
    [/^(\d+) new$/, '$1 جديد'],
    [/^For you, (\d+) new$/, 'لك، $1 جديد'],
    [/^(\d+) cards? moved$/, 'نُقلت $1 بطاقة'],
    [/^(\d+) new cards?$/, '$1 بطاقة جديدة'],
    [/^(\d+) new comments?$/, '$1 تعليق جديد'],
    [/^(\d+) cards? given to you$/, 'أُسندت إليك $1 بطاقة'],
    [/^(\d+) of your cards (?:is|are) now overdue$/, '$1 من بطاقاتك متأخرة الآن'],
    [/^(\d+) more cards? with later or no due dates$/, '$1 بطاقة أخرى بموعد لاحق أو بلا موعد'],
    [/^Changes by your teammates since (.+)\.$/, 'تغييرات زملائك منذ $1.'],
    [/^Due (.+)$/, 'تستحق $1'],
    [/^(\d+)d idle$/, 'خاملة $1 ي'],
    [/^Waiting on (.+)$/, 'بانتظار $1'],
    [/^Reminder (.+)$/, 'تذكير $1'],
    [/^(\d+)\/(\d+) steps$/, '$1/$2 خطوات'],
    [/^(\d+) comments?$/, '$1 تعليق'],
    [/^(\d+) of (\d+) done$/, '$1 من $2 منجزة'],
    [/^(\d+) cards? found$/, 'عُثر على $1 بطاقة'],
    [/^(\d+) cards? added$/, 'أُضيفت $1 بطاقة'],
    [/^Added: (.+)$/, 'أُضيفت: $1'],
    [/^People \((\d+)\)$/, 'الأشخاص ($1)'],
    [/^People · (\d+)$/, 'الأشخاص · $1'],
    [/^Ideas · (\d+)$/, 'الأفكار · $1'],
    [/^(.+) on (Windows|Mac|Linux|Android|iPhone or iPad)$/, (m, a, b) => a + ' على ' + ({ 'iPhone or iPad': 'iPhone أو iPad' }[b] || b)],
    [/^Created in (.+)$/, (m, a) => 'أُنشئت في ' + (AR[a.split(' · ')[0]] || a.split(' · ')[0]) + (a.includes(' · ') ? ' · ' + a.split(' · ').slice(1).join(' · ') : '')],
    [/^(.+) → (.+)$/, (m, a, b) => (AR[a] || a) + ' ← ' + (AR[b] || b)],
    [/^Join (.+)$/, 'انضم إلى $1'],
    [/^Quick actions for (.+)$/, 'إجراءات سريعة لـ $1'],
    [/^(P[0-3]) · (.+)$/, (m, a, b) => a + ' · ' + (AR[b] || b)],
    [/^Uploading (.+)…$/, 'جارٍ رفع $1…'],
    [/^(\d+) files?$/, '$1 ملف'],
    [/^Continue with (.+)$/, 'المتابعة باستخدام $1'],
    [/^Admin: (.*)$/, 'الإدارة: $1'],
    [/^Remove (.+)\?$/, 'إزالة $1؟'],
    [/^Leave (.+)\?$/, 'مغادرة $1؟'],
    [/^Restore (\d+) items$/, 'استعادة $1 عنصر'],
    [/^(\d+) items restored\.$/, 'استُعيد $1 عنصر.'],
    [/^Due in the next 7 days \((\d+)\)$/, 'مستحقة خلال 7 أيام ($1)'],
    [/^Times are in your time zone, (.+)\.$/, 'الأوقات بحسب منطقتك الزمنية، $1.'],
    [/^Board options for (.+)$/, 'خيارات اللوحة $1'],
    [/^Owner: (.+)$/, 'المسؤول: $1'],
  ];

  function tr(s) {
    const k = s.trim();
    if (!k || !/[A-Za-z]/.test(k)) return null;
    let v = AR[k];
    if (v === undefined) {
      for (const [re, rep] of PATTERNS) if (re.test(k)) { v = k.replace(re, rep); break; }
    }
    return v === undefined ? null : s.replace(k, v);
  }
  window.TB_I18N.t = (s) => tr(String(s)) ?? s;

  const SKIP = 'script,style,textarea,[translate="no"],[contenteditable="true"]';
  const ATTRS = ['placeholder', 'aria-label', 'title'];
  function doText(n) {
    const p = n.parentElement;
    if (!p || p.closest(SKIP)) return;
    const v = tr(n.nodeValue);
    if (v !== null && v !== n.nodeValue) n.nodeValue = v;
  }
  function doAttrs(el) {
    if (el.closest(SKIP.replace('textarea,', ''))) return;
    for (const a of ATTRS) {
      const old = el.getAttribute(a);
      if (old) { const v = tr(old); if (v !== null && v !== old) el.setAttribute(a, v); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    if (root.matches && root.matches('[translate="no"],script,style')) return;
    doAttrs(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
    }
    const t = tr(document.title);
    if (t !== null && t !== document.title) document.title = t;
  });
  function start() {
    walk(document.body);
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
