#define MyAppName "AXML"
#define MyAppVersion "0.1.6"
#define MyAppPublisher "AVORERXML"
#define MyAppExeName "AXML.exe"

[Setup]
AppId={{D53C98F4-63A8-4B7D-A4A2-9A2C0D8B42E1}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\AXML
DisableDirPage=no
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0.17763
OutputDir=..\artifacts
OutputBaseFilename=AXML-Setup-x64
SetupIconFile=..\src\AVORERXMLDesktop\assets\avorerxml.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=force
RestartApplications=no
VersionInfoVersion=0.1.6.0
VersionInfoCompany=AVORERXML
VersionInfoDescription=AXML Installer

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"; GroupDescription: "Дополнительные ярлыки:"; Flags: unchecked

[Files]
Source: "..\artifacts\win-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\artifacts\WebView2Bootstrapper.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{tmp}\WebView2Bootstrapper.exe"; Parameters: "/silent /install"; StatusMsg: "Установка Microsoft Edge WebView2 Runtime..."; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyAppExeName}"; Description: "Запустить AXML"; Flags: postinstall nowait skipifsilent

[Code]
function InitializeUninstall(): Boolean;
var
  ResultCode: Integer;
begin
  { Завершаем приложение, включая экземпляр, скрытый в системном трее. }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM AXML.exe', '',
    SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := True;
end;
