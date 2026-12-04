import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { withStyles } from '@mui/styles';
import Stepper from '@mui/material/Stepper';
import io from 'socket.io-client';
import { IntlProvider } from 'react-intl';

import styles from './styles/styles';
import TopAppBar from './components/TopAppBar/TopAppBar';
import SourceStep from './components/AppStepper/SourceStep';
import VersionStep from './components/AppStepper/VersionStep/VersionStep';
import WifiStep from './components/AppStepper/WifiStep';
import FeaturesStep from './components/AppStepper/FeaturesStep/FeaturesStep';
import CustomParametersStep from './components/AppStepper/CustomParametersStep';
import MessageBox from './components/MessageBox/MessageBox';
import DownloadLinks from './components/DownloadLinks/DownloadLinks';
import { allMessages, defaultLanguage } from './locales/languages';
import { tasmotaGUILanguages } from './components/AppStepper/VersionStep/Variables/Languages';
import availableFeatures from './components/AppStepper/FeaturesStep/AvailableFeatures';

import { StyledEngineProvider } from '@mui/material/styles';

const browserLanguage = navigator.language.toLocaleLowerCase();

console.log(`Detected browser language: ${browserLanguage}`);

let tcGUILanguage = defaultLanguage;

Object.keys(allMessages).some((l) => {
  const found = allMessages[l].browserLang.includes(browserLanguage);
  if (found) {
    tcGUILanguage = l;
  }
  return found;
});

console.log(`TasmoCompiler GUI language set to ${tcGUILanguage}`);

const theme = createTheme({
  palette: {
    primary: {
      main: '#3F51B5',
    },
    secondary: {
      main: '#F50057',
    },
  },
});

class App extends Component {
  constructor(props) {
    super(props);
    this.state = {
      activeStep: 0,
      tags: [],
      compiling: false,
      showMessageBox: false,
      showDownloadLinks: false,
      compileMessages: '',
      diagnosticPostResult: '',
      diagnosticRunning: false,
      features: {},
      network: {},
      version: {},
      customParams: '',
      tcGUILanguage,
    };
    this.handleNext = this.handleNext.bind(this);
    this.handleBack = this.handleBack.bind(this);
    this.handleCompile = this.handleCompile.bind(this);
    this.changeLanguage = this.changeLanguage.bind(this);
  }

  componentDidMount() {
    this.socket = io();
    this.socket.on('connect', () => {
      if (this.buildId) this.socket.emit('compile:subscribe', this.buildId);
    });
    this.socket.on('compile:state', (data) => {
      if (data.id !== this.buildId) return;
      this.setState({
        compileMessages: data.log,
        compiling: data.running,
        showDownloadLinks: !data.running && Boolean(data.result && data.result.ok),
      });
    });

    this.changeLanguage(this.state.tcGUILanguage);
  }

  componentWillUnmount() {
    if (this.socket) this.socket.disconnect();
  }

  handleNext = (data) => {
    this.setState((state) => ({
      activeStep: state.activeStep + 1,
      ...data,
    }));
  };

  handleBack = () => {
    this.setState((state) => ({
      activeStep: state.activeStep - 1,
      compileMessages: '',
      showMessageBox: false,
      showDownloadLinks: false,
    }));
  };

  testDiagnosticPost = () => {
    this.setState({ diagnosticPostResult: 'Enviando POST de prueba (no inicia compilación)...' });
    fetch('/api/v1/diagnostic-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ probe: 'render-cloudflare-post', timestamp: new Date().toISOString() }),
    })
      .then(async (res) => {
        const body = await res.text();
        this.setState({
          diagnosticPostResult: `HTTP ${res.status} ${res.statusText}\\nURL: ${res.url}\\nContent-Type: ${res.headers.get('content-type') || '(sin dato)'}\\nCF-Ray: ${res.headers.get('cf-ray') || '(no expuesto al navegador)'}\\nRespuesta:\\n${body.slice(0, 2000)}`,
        });
      })
      .catch((error) => {
        this.setState({ diagnosticPostResult: `Error: ${error.name}: ${error.message}` });
      });
  };

  testDiagnosticMatrix = async () => {
    this.setState({ diagnosticPostResult: 'Ejecutando pruebas sin compilar...', diagnosticRunning: true });
    const version = { version: 'development' };
    const features = { USE_I2C: true, USE_SPI: true };
    const tests = [
      ['A0: control', '/api/v1/diagnostic-post', {}],
      ['A: ruta compile, JSON vacío', '/api/v1/compile', {}],
      ['B: versión ficticia', '/api/v1/diagnostic-post', { version }],
      ['C: versión y funciones ficticias', '/api/v1/diagnostic-post', { version, features }],
      ['D: parámetros de ejemplo', '/api/v1/diagnostic-post', { version, features, customParams: '#define USE_I2C\n#define USE_SPI' }],
      ['E: red ficticia', '/api/v1/diagnostic-post', { version, features, customParams: '#define USE_I2C\n#define USE_SPI', network: { ssid: 'TEST_ONLY', password: 'TEST_ONLY' } }],
    ];
    const results = [];
    try {
      for (const [label, url, payload] of tests) {
        try {
          const body = JSON.stringify(payload);
          const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
          const contentType = res.headers.get('content-type') || '';
          const ray = res.headers.get('cf-ray') || 'no disponible';
          const response = await res.text();
          results.push(label + ': HTTP ' + res.status + ' | ' + new Blob([body]).size + ' bytes | ' + contentType + ' | CF-Ray: ' + ray + (contentType.includes('application/json') ? ' | ' + response.slice(0, 500) : ''));
        } catch (error) {
          results.push(label + ': ' + error.message);
        }
        this.setState({ diagnosticPostResult: results.join('\n\n') });
      }
    } finally {
      this.setState({ diagnosticRunning: false });
    }
  };

  testDiagnosticReal = async () => {
    if (!window.confirm('Usa únicamente datos ficticios en todos los campos, incluidos parámetros personalizados y opciones de funciones. ¿Confirmas que no contienen datos privados?')) return;
    const selected = this.versionStep && this.versionStep.state;
    if (!selected) {
      this.setState({ diagnosticPostResult: 'No se pudo leer la versión seleccionada.' });
      return;
    }
    const { compiling, showMessageBox, message, activeStep, tags, compileMessages, diagnosticPostResult, diagnosticRunning, ...rest } = this.state;
    const original = { ...rest, version: selected, showDownloadLinks: false };
    const { version, features, customParams, network } = original;
    const safeNetwork = {
      STA_SSID1: 'TEST_ONLY', STA_PASS1: 'TEST_ONLY',
      WIFI_IP_ADDRESS: '192.0.2.10', WIFI_SUBNETMASK: '255.255.255.0',
      WIFI_GATEWAY: '192.0.2.1', WIFI_DNS: '192.0.2.53',
      showPassword: false, staticIPEnabled: Boolean(network.staticIPEnabled),
    };
    const tests = [
      ['G: versión', { version }],
      ['H: funciones', { version, features }],
      ['I: parámetros', { version, features, customParams }],
      ['J: configuración de prueba', { ...original, network: safeNetwork }],
    ];
    const results = ['F: tamaño original local: ' + new Blob([JSON.stringify(original)]).size + ' bytes (no enviado)'];
    this.setState({ diagnosticRunning: true, diagnosticPostResult: results.join('\n') });
    try {
      for (const [label, payload] of tests) {
        try {
          const body = JSON.stringify(payload);
          const res = await fetch('/api/v1/diagnostic-post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
          await res.text();
          results.push(label + ': HTTP ' + res.status + ' | ' + new Blob([body]).size + ' bytes | ' + (res.headers.get('content-type') || '') + ' | CF-Ray: ' + (res.headers.get('cf-ray') || 'no disponible'));
          if (res.status === 403) {
            results.push('Prueba detenida ante el bloqueo; consultar a Render con el CF-Ray.');
            break;
          }
        } catch (error) {
          results.push(label + ': ' + error.message);
          break;
        }
        this.setState({ diagnosticPostResult: results.join('\n\n') });
      }
    } finally {
      this.setState({ diagnosticRunning: false, diagnosticPostResult: results.join('\n\n') });
    }
  };

  testDiagnosticSize = async () => {
    this.setState({ diagnosticRunning: true, diagnosticPostResult: 'Probando tamaños con JSON neutro...' });
    const results = [];
    try {
      for (const size of [1024, 2048, 4096, 4274, 4521]) {
        const overhead = new Blob([JSON.stringify({ probe: '' })]).size;
        const body = JSON.stringify({ probe: 'a'.repeat(size - overhead) });
        try {
          const res = await fetch('/api/v1/diagnostic-post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
          await res.text();
          results.push(new Blob([body]).size + ' bytes | HTTP ' + res.status + ' | ' + (res.headers.get('content-type') || '') + ' | CF-Ray: ' + (res.headers.get('cf-ray') || 'no disponible'));
          if (!res.ok) {
            results.push('Prueba detenida ante respuesta no exitosa.');
            break;
          }
        } catch (error) {
          results.push(size + ' bytes: ' + error.message);
          break;
        }
        this.setState({ diagnosticPostResult: results.join('\n\n') });
      }
    } finally {
      this.setState({ diagnosticRunning: false, diagnosticPostResult: results.join('\n\n') });
    }
  };

  handleCompile = (data) => {
    const uri = '/api/v1/compile';
    if (this.state.compiling) return;
    this.buildId = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');

    this.setState(
      {
        compiling: true,
        showMessageBox: true,
        compileMessages: '',
        showDownloadLinks: false,
        ...data,
      },
      () => {
        const { compiling, showMessageBox, message, activeStep, tags, compileMessages, diagnosticPostResult, diagnosticRunning, ...postData } = this.state;

        this.setState({ compileMessages: 'DIAGNÓSTICO: botón ejecutado. Preparando POST /api/v1/compile...\\n' });

        try {
          const requestUrl = new URL(uri, window.location.href).href;
          this.setState((state) => ({
            compileMessages: `${state.compileMessages}DIAGNÓSTICO: URL solicitada: ${requestUrl}\\n`,
          }));

          fetch(uri, {
            method: 'POST',
            body: JSON.stringify({ ...postData, buildId: this.buildId }),
            headers: { 'Content-Type': 'application/json' },
          })
            .then((res) => {
              const contentType = res.headers.get('content-type') || '(sin content-type)';
              return res.text().then((body) => {
                this.setState((state) => ({
                  compileMessages: `${state.compileMessages}DIAGNÓSTICO: respuesta HTTP ${res.status} ${res.statusText}.\\nURL de respuesta: ${res.url}\\nContent-Type: ${contentType}\\nCabeceras de respuesta:\\n${Array.from(res.headers.entries()).map(([key, value]) => `${key}: ${value}`).join('\\n')}\\nCuerpo inicial (máx. 500 caracteres):\\n${body.slice(0, 500)}\\nCuerpo final (últimos 2500 caracteres):\\n${body.slice(-2500)}\\n`,
                }));

                let json;
                try {
                  json = JSON.parse(body);
                } catch (error) {
                  this.setState((state) => ({
                    compileMessages: `${state.compileMessages}DIAGNÓSTICO: la respuesta no es JSON válido.\\n`,
                    compiling: false,
                  }));
                  return null;
                }
                return json;
              });
            })
            .then((json) => {
              if (!json) return;
              this.setState((state) => ({
                compileMessages: `${state.compileMessages}DIAGNÓSTICO: JSON recibido (ok=${json.ok}).\\n`,
              }));
              if (json.ok) {
                this.socket.emit('compile:subscribe', this.buildId);
              }
              if (!json.ok) {
                this.setState((state) => ({
                  compileMessages: `${state.compileMessages}${json.message}\\n`,
                  compiling: false,
                }));
              }
            })
            .catch((error) => {
              this.setState((state) => ({
                compileMessages: `${state.compileMessages}DIAGNÓSTICO: error en petición/respuesta: ${error.name}: ${error.message}\\n`,
                compiling: false,
              }));
            });
        } catch (error) {
          this.setState((state) => ({
            compileMessages: `${state.compileMessages}DIAGNÓSTICO: excepción al iniciar fetch: ${error.name}: ${error.message}\\n`,
            compiling: false,
          }));
        }
      }
    );
  };

  changeLanguage = (lang) => {
    tasmotaGUILanguages.sort((a, b) => {
      return allMessages[lang]['source'][a.name].localeCompare(allMessages[lang]['source'][b.name]);
    });
    availableFeatures.sort((a, b) => {
      return allMessages[lang]['source'][a.description].localeCompare(allMessages[lang]['source'][b.description]);
    });
    this.setState({ tcGUILanguage: lang });
  };

  render() {
    const { classes } = this.props;

    const { activeStep, tags, compiling, showMessageBox, showDownloadLinks, compileMessages, tcGUILanguage, ...other } =
      this.state;

    const bnHandlersProps = {
      backHandler: this.handleBack,
      nextHandler: this.handleNext,
    };

    return (
      <ThemeProvider theme={theme}>
        <StyledEngineProvider injectFirst>
          <IntlProvider locale={tcGUILanguage} messages={allMessages[tcGUILanguage]['source']}>
            <div className={classes.root}>
              <TopAppBar {...this.props} locale={tcGUILanguage} changeLanguage={this.changeLanguage} />
              <Stepper activeStep={activeStep} orientation='vertical' className={classes.stepper}>
                <SourceStep {...this.props} nextHandler={this.handleNext} key={1} />
                <WifiStep {...this.props} {...bnHandlersProps} key={2} />
                <FeaturesStep {...this.props} {...bnHandlersProps} key={3} />
                <CustomParametersStep {...this.props} {...bnHandlersProps} pstate={other} key={4} />
                <VersionStep
                  ref={(step) => { this.versionStep = step; }}
                  {...this.props}
                  repoTags={tags}
                  backHandler={this.handleBack}
                  compileHandler={this.handleCompile}
                  compiling={compiling}
                  key={5}
                />
              </Stepper>
              {showMessageBox && <MessageBox {...this.props} compileMessages={compileMessages} />}
              {activeStep === 4 && (
                <div style={{ margin: '16px 24px', padding: '12px', border: '1px solid #999', borderRadius: '4px' }}>
                  <button type='button' disabled={this.state.diagnosticRunning} onClick={this.testDiagnosticPost}>
                    Probar POST sin compilar
                  </button>
                  <button type='button' disabled={this.state.diagnosticRunning || compiling} onClick={this.testDiagnosticMatrix}>
                    Ejecutar fase 2 de diagnóstico
                  </button>
                  <button type='button' disabled={this.state.diagnosticRunning || compiling} onClick={this.testDiagnosticReal}>
                    Ejecutar fase 3 (solo datos ficticios)
                  </button>
                  <button type='button' disabled={this.state.diagnosticRunning || compiling} onClick={this.testDiagnosticSize}>
                    Ejecutar fase 4 (control de tamaño)
                  </button>
                  {this.state.diagnosticPostResult && (
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: '12px' }}>
                      {this.state.diagnosticPostResult}
                    </pre>
                  )}
                </div>
              )}
              {showDownloadLinks && <DownloadLinks {...this.props} features={other.features} />}
            </div>
          </IntlProvider>
        </StyledEngineProvider>
      </ThemeProvider>
    );
  }
}

App.propTypes = {
  classes: PropTypes.oneOfType([PropTypes.object]).isRequired,
};

export default withStyles(styles(theme))(App);
