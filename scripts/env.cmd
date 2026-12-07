@echo off
rem Creates or updates this repo's tool environment, then activates it in this terminal.
rem
rem   Usage, from cmd.exe:   scripts\env.cmd
rem
rem   .venv\                 the environment (ignored by git)
rem   requirements-dev.txt   Python packages installed into it, nodeenv among them
rem   .node-version          the Node.js version that nodeenv installs into it
rem   package-lock.json      the project's packages, installed into node_modules\ with npm ci
rem   bin\                   the training command, put on the path
rem
rem The machine needs only Python 3. Node.js, npm, npm's cache and whatever npm
rem installs with -g all live inside .venv: delete that folder and node_modules\
rem to remove everything.
rem Run this again after changing any file above; it updates only what differs.
rem To leave the environment, type: deactivate

for %%i in ("%~dp0..") do set "_ENV_ROOT=%%~fi"
set "_ENV_VENV=%_ENV_ROOT%\.venv"
set "_ENV_PY="
set "_ENV_WANT="
set "_ENV_HAVE="

if exist "%_ENV_VENV%\Scripts\python.exe" goto :activate

py -3 -c "import venv" >nul 2>nul && set "_ENV_PY=py -3"
if not defined _ENV_PY (python -c "import venv" >nul 2>nul && set "_ENV_PY=python")
if not defined _ENV_PY (
    echo env: Python 3 was not found. Install it, then run this script again.
    goto :fail
)
echo env: creating %_ENV_VENV%
%_ENV_PY% -m venv "%_ENV_VENV%"
if errorlevel 1 goto :fail

:activate
call "%_ENV_VENV%\Scripts\activate.bat"
if errorlevel 1 goto :fail

python -m pip install --disable-pip-version-check --no-cache-dir -r "%_ENV_ROOT%\requirements-dev.txt"
if errorlevel 1 goto :fail

if not exist "%_ENV_ROOT%\.node-version" (
    echo env: %_ENV_ROOT%\.node-version is missing.
    goto :fail
)
for /f "usebackq tokens=1" %%v in ("%_ENV_ROOT%\.node-version") do set "_ENV_WANT=%%v"
if not defined _ENV_WANT (
    echo env: %_ENV_ROOT%\.node-version is empty.
    goto :fail
)
if exist "%_ENV_VENV%\Scripts\node.exe" for /f "delims=" %%v in ('"%_ENV_VENV%\Scripts\node.exe" --version') do set "_ENV_HAVE=%%v"
if "%_ENV_HAVE%"=="v%_ENV_WANT%" goto :ready

echo env: installing Node.js %_ENV_WANT% into %_ENV_VENV%
nodeenv --python-virtualenv --force --prebuilt --node=%_ENV_WANT%
if errorlevel 1 goto :fail
call "%_ENV_VENV%\Scripts\activate.bat"
if errorlevel 1 goto :fail

:ready
rem Keep npm's global installs and its cache inside the environment.
set "NPM_CONFIG_PREFIX=%_ENV_VENV%\Scripts"
set "NPM_CONFIG_CACHE=%_ENV_VENV%\.npm-cache"

rem Install the project's packages when package-lock.json changed since the last install.
if not exist "%_ENV_ROOT%\package-lock.json" goto :packages_done
fc /b "%_ENV_ROOT%\package-lock.json" "%_ENV_ROOT%\node_modules\.env-lock" >nul 2>nul && goto :packages_done
echo env: installing the project's packages
pushd "%_ENV_ROOT%"
call npm ci --no-audit --no-fund
set "_ENV_NPM=%errorlevel%"
popd
if not "%_ENV_NPM%"=="0" goto :fail
copy /y "%_ENV_ROOT%\package-lock.json" "%_ENV_ROOT%\node_modules\.env-lock" >nul
if errorlevel 1 goto :fail
:packages_done

rem The training command, bin\training.cmd. Deactivating takes it off the path again.
set "PATH=%_ENV_ROOT%\bin;%PATH%"

echo env: ready. Python, Node.js %_ENV_WANT% and the training command from %_ENV_ROOT%
set "_ENV_ROOT="
set "_ENV_VENV="
set "_ENV_PY="
set "_ENV_WANT="
set "_ENV_HAVE="
set "_ENV_NPM="
exit /b 0

:fail
echo env: failed. The environment may be incomplete; fix the problem above and run this again.
set "_ENV_ROOT="
set "_ENV_VENV="
set "_ENV_PY="
set "_ENV_WANT="
set "_ENV_HAVE="
set "_ENV_NPM="
exit /b 1
