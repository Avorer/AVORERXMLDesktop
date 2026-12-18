# AXML

Официальное настольное приложение мессенджера AXML для Windows 10 и Windows 11.

Приложение открывает существующий веб-клиент https://xm.avorerxml.ru в отдельном окне. Интерфейс мессенджера не дублируется и не переписывается: обновления веб-клиента становятся доступны в настольном приложении автоматически.

## Технологии
- C# и WPF
- .NET 8
- Microsoft Edge WebView2
- Inno Setup для создания установщика
- GitHub Actions для автоматической сборки Windows x64

## Возможности
- Отдельное окно AXML без интерфейса браузера.
- Сохранение авторизации и cookies между запусками.
- Постоянный профиль WebView2 в LocalAppData\AVORERXMLDesktop\WebView2 (совместимость с предыдущей сборкой).
- Открытие внешних ссылок в браузере Windows.
- Сворачивание в системный трей при закрытии окна; меню трея открывается одним нажатием.
- Запуск только одного экземпляра: повторный запуск показывает уже открытое окно.
- Системные уведомления Windows о новых сообщениях (имя отправителя и название чата, без текста); нажатие открывает нужный чат, а открытие чата в мессенджере убирает уведомление.
- Цвет верхней панели окна следует теме мессенджера.
- Фирменная иконка AVORERXML в приложении и ярлыках.
- Установщик с ярлыком AXML в меню «Пуск», необязательным ярлыком на рабочем столе и деинсталлятором Windows.
- Установка Microsoft Edge WebView2 Runtime через установщик.
- Журнал ошибок запуска в LocalAppData\AXML\Logs\startup.log.
- Автоматическая сборка EXE и Setup.exe через GitHub Actions.

## Требования
- Windows 10 версии 1809 (сборка 17763) или новее, либо Windows 11.
- Windows x64.
- Подключение к интернету для первого запуска и установки WebView2 Runtime.

Установщик включает WebView2 Evergreen Bootstrapper. Во время установки он проверяет наличие Runtime и устанавливает или обновляет его при необходимости.

## Получение установщика
После успешного запуска GitHub Actions откройте раздел Actions репозитория и скачайте артефакт AXML-Windows-x64. Внутри будут:
- AXML-Setup-x64.exe — рекомендуемый установщик.
- AXML.exe — переносимый EXE без установки.

## Локальная сборка
Требуются .NET 8 SDK и Inno Setup 6. В PowerShell из корня репозитория:

    ./scripts/prepare-assets.ps1
    dotnet restore src/AVORERXMLDesktop/AVORERXMLDesktop.csproj
    dotnet publish src/AVORERXMLDesktop/AVORERXMLDesktop.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o artifacts/win-x64
    New-Item -ItemType Directory -Force artifacts
    Invoke-WebRequest "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -OutFile "artifacts/WebView2Bootstrapper.exe"
    & "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer/AVORERXMLDesktop.iss

## Безопасность и ограничения
- Приложение загружает основной сайт AXML во встроенном окне.
- Внешние HTTP/HTTPS-ссылки открываются системным браузером.
- Сессия хранится локально в профиле WebView2 текущего Windows-пользователя.
- WebView2 Runtime обновляется отдельно через Microsoft Evergreen Runtime.
- Windows 7/8/8.1 в эту сборку не входят; Legacy-версия будет отдельным этапом.

Текущая версия: 0.1.6.
