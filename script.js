/**
 * ============================================================================
 * SciCalc Pro — Motor Matemático y Controlador de Interfaz (JavaScript ES6+)
 * ============================================================================
 * Arquitectura modular con separación de responsabilidades (SoC):
 *   1. MathEngine           -> Analizador léxico (Tokenizer), algoritmo
 *                              Shunting-Yard (infijo -> RPN) y evaluador
 *                              seguro de pila SIN utilizar eval().
 *   2. HistoryManager       -> Gestión del historial con persistencia en
 *                              localStorage.
 *   3. ScientificCalculator -> Controlador del estado, delegación de eventos
 *                              del DOM y soporte completo de teclado físico.
 * ============================================================================
 */

'use strict';

/* ============================================================================
 * 1. MOTOR MATEMÁTICO (MathEngine)
 * ============================================================================ */
class MathEngine {
  /**
   * Constantes matemáticas reconocidas.
   */
  static CONSTANTS = {
    'π': Math.PI,
    'e': Math.E
  };

  /**
   * Nombres de funciones ordenados de mayor a menor longitud para
   * reconocimiento por prefijo exacto (evita colisiones como "log2" vs "log"
   * o "exp" vs la constante "e").
   */
  static FUNCTION_NAMES = [
    'asinh', 'acosh', 'atanh', 'floor',
    'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'sqrt', 'cbrt', 'log2',
    'sin', 'cos', 'tan', 'log', 'abs', 'exp',
    'ln'
  ];

  /**
   * Tabla de precedencia y asociatividad de operadores.
   * Mayor valor numérico = mayor prioridad.
   */
  static OPERATORS = {
    '+':   { prec: 1, assoc: 'left'  },
    '-':   { prec: 1, assoc: 'left'  },
    '*':   { prec: 2, assoc: 'left'  },
    '/':   { prec: 2, assoc: 'left'  },
    'mod': { prec: 2, assoc: 'left'  },
    'u-':  { prec: 3, assoc: 'right' }, // Menos unario (ej. -2^2 = -(2^2) = -4)
    'u+':  { prec: 3, assoc: 'right' }, // Más unario
    '^':   { prec: 4, assoc: 'right' }  // Potencia asociativa a la derecha (2^3^2 = 512)
  };

  /**
   * Evalúa una expresión matemática en formato texto de manera segura.
   * @param {string} rawExpression - Expresión introducida por el usuario.
   * @param {'DEG'|'RAD'|'GRAD'} angleMode - Unidad angular activa.
   * @returns {number} Resultado numérico calculado.
   */
  static evaluate(rawExpression, angleMode = 'DEG') {
    if (!rawExpression || !rawExpression.trim()) {
      throw new Error('Expresión vacía');
    }

    const normalized = this.normalize(rawExpression);
    const rawTokens = this.tokenize(normalized);
    const tokens = this.insertImplicitMultiplication(rawTokens);
    const rpnQueue = this.toRPN(tokens);
    const result = this.evaluateRPN(rpnQueue, angleMode);

    if (!Number.isFinite(result)) {
      throw new Error('Resultado fuera de rango');
    }

    // Limpiar ruido residual de punto flotante cercano a cero (ej. sin(180°) -> 0)
    return Math.abs(result) < 1e-13 ? 0 : result;
  }

  /**
   * Normaliza símbolos visuales (×, ÷, −) y cierra automáticamente paréntesis abiertos.
   */
  static normalize(expr) {
    let clean = expr
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/−/g, '-')
      .replace(/\s+/g, ' ')
      .trim();

    const openCount = (clean.match(/\(/g) || []).length;
    const closeCount = (clean.match(/\)/g) || []).length;
    if (openCount > closeCount) {
      clean += ')'.repeat(openCount - closeCount);
    }

    return clean;
  }

  /**
   * Fase 1: Analizador Léxico (Lexer / Tokenizer).
   * Transforma la cadena de texto en una secuencia de tokens tipados.
   */
  static tokenize(expr) {
    const tokens = [];
    let i = 0;

    while (i < expr.length) {
      const ch = expr[i];

      // Ignorar espacios
      if (ch === ' ') {
        i++;
        continue;
      }

      // Números (enteros, decimales y notación científica con 'E', ej. 1.5E-4)
      if (/[0-9.]/.test(ch)) {
        let numStr = '';
        let hasDot = false;

        while (i < expr.length && /[0-9.]/.test(expr[i])) {
          if (expr[i] === '.') {
            if (hasDot) throw new Error('Número decimal inválido');
            hasDot = true;
          }
          numStr += expr[i++];
        }

        // Notación científica explícita (E seguido opcionalmente de +/- y dígitos)
        if (i < expr.length && expr[i] === 'E') {
          numStr += expr[i++];
          if (i < expr.length && (expr[i] === '+' || expr[i] === '-')) {
            numStr += expr[i++];
          }
          let expDigits = '';
          while (i < expr.length && /[0-9]/.test(expr[i])) {
            expDigits += expr[i++];
          }
          if (!expDigits) {
            throw new Error('Exponente científico incompleto');
          }
          numStr += expDigits;
        }

        if (numStr === '.') {
          throw new Error('Punto decimal aislado');
        }

        const numericValue = Number(numStr);
        if (Number.isNaN(numericValue)) {
          throw new Error(`Número inválido: ${numStr}`);
        }

        tokens.push({ type: 'NUMBER', value: numericValue });
        continue;
      }

      // Constante Pi
      if (ch === 'π') {
        tokens.push({ type: 'CONSTANT', value: 'π' });
        i++;
        continue;
      }

      // Funciones, operador 'mod' y constante 'e' (búsqueda por prefijo más largo)
      if (/[a-zA-Z]/.test(ch)) {
        const remainingLower = expr.slice(i).toLowerCase();

        // Comprobar operador 'mod'
        if (remainingLower.startsWith('mod')) {
          tokens.push({ type: 'OPERATOR', value: 'mod' });
          i += 3;
          continue;
        }

        // Comprobar funciones matemáticas
        const matchedFn = this.FUNCTION_NAMES.find((fn) => remainingLower.startsWith(fn));
        if (matchedFn) {
          tokens.push({ type: 'FUNCTION', value: matchedFn });
          i += matchedFn.length;
          continue;
        }

        // Comprobar constante de Euler 'e'
        if (ch === 'e') {
          tokens.push({ type: 'CONSTANT', value: 'e' });
          i++;
          continue;
        }

        throw new Error(`Símbolo desconocido cerca de "${expr.slice(i, i + 4)}"`);
      }

      // Paréntesis
      if (ch === '(') {
        tokens.push({ type: 'LPAREN', value: '(' });
        i++;
        continue;
      }

      if (ch === ')') {
        tokens.push({ type: 'RPAREN', value: ')' });
        i++;
        continue;
      }

      // Operadores postfijos (! factorial, % porcentaje)
      if (ch === '!' || ch === '%') {
        tokens.push({ type: 'POSTFIX', value: ch });
        i++;
        continue;
      }

      // Operadores binarios y prefijos unarios
      if (['+', '-', '*', '/', '^'].includes(ch)) {
        const prev = tokens[tokens.length - 1];
        const isUnaryPosition =
          !prev ||
          prev.type === 'OPERATOR' ||
          prev.type === 'UNARY' ||
          prev.type === 'LPAREN' ||
          prev.type === 'FUNCTION';

        if ((ch === '-' || ch === '+') && isUnaryPosition) {
          tokens.push({ type: 'UNARY', value: ch === '-' ? 'u-' : 'u+' });
        } else {
          tokens.push({ type: 'OPERATOR', value: ch });
        }
        i++;
        continue;
      }

      throw new Error(`Carácter no soportado: "${ch}"`);
    }

    return tokens;
  }

  /**
   * Fase 2: Inserta multiplicaciones implícitas.
   * Permite notación matemática natural: 2π, 3(4+5), (2+1)(3+2), 2sin(30), eπ.
   */
  static insertImplicitMultiplication(tokens) {
    const result = [];

    for (let i = 0; i < tokens.length; i++) {
      const current = tokens[i];
      const prev = result[result.length - 1];

      if (prev) {
        const prevCanMultiply =
          prev.type === 'NUMBER' ||
          prev.type === 'CONSTANT' ||
          prev.type === 'RPAREN' ||
          prev.type === 'POSTFIX';

        const currCanBeMultiplied =
          current.type === 'LPAREN' ||
          current.type === 'FUNCTION' ||
          current.type === 'CONSTANT' ||
          current.type === 'NUMBER';

        if (prevCanMultiply && currCanBeMultiplied) {
          result.push({ type: 'OPERATOR', value: '*' });
        }
      }

      result.push(current);
    }

    return result;
  }

  /**
   * Fase 3: Algoritmo Shunting-Yard (Edsger Dijkstra).
   * Convierte la secuencia infija a Reverse Polish Notation (RPN / Postfija).
   */
  static toRPN(tokens) {
    const output = [];
    const opStack = [];

    for (const token of tokens) {
      switch (token.type) {
        case 'NUMBER':
        case 'CONSTANT':
        case 'POSTFIX':
          // Los operadores postfijos (! y %) tienen la mayor precedencia y
          // pasan directamente a la cola de salida tras su operando.
          output.push(token);
          break;

        case 'FUNCTION':
        case 'UNARY':
        case 'LPAREN':
          // Los prefijos unarios (u-, u+) nunca extraen operadores binarios
          // previos de la pila (asegura que 2^-3 se evalúe como 2^(-3)).
          opStack.push(token);
          break;

        case 'OPERATOR': {
          const currOp = this.OPERATORS[token.value];
          while (opStack.length > 0) {
            const top = opStack[opStack.length - 1];
            if (top.type === 'LPAREN') break;

            if (top.type === 'FUNCTION') {
              output.push(opStack.pop());
              continue;
            }

            const topOp = this.OPERATORS[top.value];
            if (!topOp) break;

            const shouldPop =
              (currOp.assoc === 'left' && currOp.prec <= topOp.prec) ||
              (currOp.assoc === 'right' && currOp.prec < topOp.prec);

            if (shouldPop) {
              output.push(opStack.pop());
            } else {
              break;
            }
          }
          opStack.push(token);
          break;
        }

        case 'RPAREN': {
          let foundLeftParen = false;
          while (opStack.length > 0) {
            const top = opStack.pop();
            if (top.type === 'LPAREN') {
              foundLeftParen = true;
              break;
            }
            output.push(top);
          }
          if (!foundLeftParen) {
            throw new Error('Paréntesis desbalanceados');
          }
          if (opStack.length > 0 && opStack[opStack.length - 1].type === 'FUNCTION') {
            output.push(opStack.pop());
          }
          break;
        }
      }
    }

    while (opStack.length > 0) {
      const top = opStack.pop();
      if (top.type === 'LPAREN' || top.type === 'RPAREN') {
        throw new Error('Paréntesis desbalanceados');
      }
      output.push(top);
    }

    return output;
  }

  /**
   * Fase 4: Evaluador de pila RPN.
   */
  static evaluateRPN(rpnQueue, angleMode) {
    const stack = [];

    for (const token of rpnQueue) {
      if (token.type === 'NUMBER') {
        stack.push(token.value);
      } else if (token.type === 'CONSTANT') {
        stack.push(this.CONSTANTS[token.value]);
      } else if (token.type === 'UNARY') {
        if (stack.length < 1) throw new Error('Sintaxis inválida');
        const val = stack.pop();
        stack.push(token.value === 'u-' ? -val : val);
      } else if (token.type === 'POSTFIX') {
        if (stack.length < 1) throw new Error('Sintaxis inválida');
        const val = stack.pop();
        if (token.value === '!') {
          stack.push(this.factorial(val));
        } else if (token.value === '%') {
          stack.push(val / 100);
        }
      } else if (token.type === 'OPERATOR') {
        if (stack.length < 2) throw new Error('Operando faltante');
        const b = stack.pop();
        const a = stack.pop();
        stack.push(this.applyBinaryOp(token.value, a, b));
      } else if (token.type === 'FUNCTION') {
        if (stack.length < 1) throw new Error(`Falta argumento en ${token.value}()`);
        const arg = stack.pop();
        stack.push(this.applyFunction(token.value, arg, angleMode));
      }
    }

    if (stack.length !== 1) {
      throw new Error('Expresión mal formada');
    }

    return stack[0];
  }

  /**
   * Ejecuta operadores binarios con validación de dominio.
   */
  static applyBinaryOp(op, a, b) {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/':
        if (b === 0) throw new Error('División por cero');
        return a / b;
      case 'mod':
        if (b === 0) throw new Error('Módulo por cero');
        return a % b;
      case '^': {
        const res = Math.pow(a, b);
        if (Number.isNaN(res)) throw new Error('Dominio inválido en potencia');
        return res;
      }
      default:
        throw new Error(`Operador desconocido: ${op}`);
    }
  }

  /**
   * Ejecuta funciones científicas respetando la unidad angular activa.
   */
  static applyFunction(fn, x, angleMode) {
    const toRad = (val) => {
      if (angleMode === 'DEG') return (val * Math.PI) / 180;
      if (angleMode === 'GRAD') return (val * Math.PI) / 200;
      return val;
    };

    const fromRad = (val) => {
      if (angleMode === 'DEG') return (val * 180) / Math.PI;
      if (angleMode === 'GRAD') return (val * 200) / Math.PI;
      return val;
    };

    switch (fn) {
      // Trigonométricas directas
      case 'sin': return Math.sin(toRad(x));
      case 'cos': return Math.cos(toRad(x));
      case 'tan': {
        const rad = toRad(x);
        if (Math.abs(Math.cos(rad)) < 1e-12) {
          throw new Error('Tangente indefinida');
        }
        return Math.tan(rad);
      }

      // Trigonométricas inversas
      case 'asin':
        if (x < -1 || x > 1) throw new Error('Dominio asin: [-1, 1]');
        return fromRad(Math.asin(x));
      case 'acos':
        if (x < -1 || x > 1) throw new Error('Dominio acos: [-1, 1]');
        return fromRad(Math.acos(x));
      case 'atan':
        return fromRad(Math.atan(x));

      // Hiperbólicas e inversas
      case 'sinh': return Math.sinh(x);
      case 'cosh': return Math.cosh(x);
      case 'tanh': return Math.tanh(x);
      case 'asinh': return Math.asinh(x);
      case 'acosh':
        if (x < 1) throw new Error('Dominio acosh: x ≥ 1');
        return Math.acosh(x);
      case 'atanh':
        if (x <= -1 || x >= 1) throw new Error('Dominio atanh: (-1, 1)');
        return Math.atanh(x);

      // Logaritmos y exponenciales
      case 'log':
        if (x <= 0) throw new Error('Dominio log: x > 0');
        return Math.log10(x);
      case 'log2':
        if (x <= 0) throw new Error('Dominio log₂: x > 0');
        return Math.log2(x);
      case 'ln':
        if (x <= 0) throw new Error('Dominio ln: x > 0');
        return Math.log(x);
      case 'exp':
        return Math.exp(x);

      // Raíces y utilidades
      case 'sqrt':
        if (x < 0) throw new Error('Raíz cuadrada negativa');
        return Math.sqrt(x);
      case 'cbrt':
        return Math.cbrt(x);
      case 'abs':
        return Math.abs(x);
      case 'floor':
        return Math.floor(x);

      default:
        throw new Error(`Función no implementada: ${fn}`);
    }
  }

  /**
   * Factorial iterativo con validación de dominio (entero >= 0, n <= 170).
   */
  static factorial(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error('Factorial requiere entero ≥ 0');
    }
    if (n > 170) {
      throw new Error('Desbordamiento en factorial');
    }
    let acc = 1;
    for (let i = 2; i <= n; i++) {
      acc *= i;
    }
    return acc;
  }

  /**
   * Formatea resultados evitando artefactos IEEE 754 (ej. 0.1 + 0.2 = 0.3).
   */
  static formatResult(num) {
    if (Object.is(num, -0) || num === 0) return '0';

    const absVal = Math.abs(num);
    if (absVal >= 1e12 || (absVal > 0 && absVal < 1e-7)) {
      return num.toExponential(8).replace(/\.?0+e/, 'e').replace('e', 'E');
    }

    return String(Number(num.toPrecision(12)));
  }
}

/* ============================================================================
 * 2. GESTOR DE HISTORIAL (HistoryManager)
 * ============================================================================ */
class HistoryManager {
  constructor(storageKey = 'scicalc_history_v1', maxItems = 40) {
    this.storageKey = storageKey;
    this.maxItems = maxItems;
    this.items = this.load();
  }

  load() {
    try {
      const saved = localStorage.getItem(this.storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  }

  save() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.items));
    } catch {
      // Fallo silencioso si localStorage no está disponible
    }
  }

  add(expression, result) {
    this.items.unshift({
      id: Date.now(),
      expression,
      result
    });
    if (this.items.length > this.maxItems) {
      this.items.pop();
    }
    this.save();
  }

  clear() {
    this.items = [];
    this.save();
  }

  getAll() {
    return this.items;
  }
}

/* ============================================================================
 * 3. CONTROLADOR DE LA CALCULADORA (ScientificCalculator)
 * ============================================================================ */
class ScientificCalculator {
  constructor() {
    // Estado interno
    this.expression = '';
    this.currentDisplay = '0';
    this.lastAnswer = 0;
    this.hasAnswer = false;
    this.memory = 0;
    this.angleModes = ['DEG', 'RAD', 'GRAD'];
    this.angleModeIndex = 0;
    this.isSecond = false;
    this.isHyperbolic = false;
    this.justEvaluated = false;
    this.hasError = false;

    // Gestor de historial
    this.history = new HistoryManager();

    // Referencias cacheadas al DOM
    this.dom = {
      exprDisplay: document.getElementById('display-expression'),
      resDisplay: document.getElementById('display-result'),
      indAngle: document.getElementById('ind-angle'),
      ind2nd: document.getElementById('ind-2nd'),
      indHyp: document.getElementById('ind-hyp'),
      indMem: document.getElementById('ind-mem'),
      angleBtn: document.getElementById('angle-mode-btn'),
      themeBtn: document.getElementById('theme-toggle-btn'),
      historyToggleBtn: document.getElementById('history-toggle-btn'),
      historyPanel: document.getElementById('history-panel'),
      historyList: document.getElementById('history-list'),
      clearHistoryBtn: document.getElementById('clear-history-btn'),
      keypad: document.getElementById('keypad'),
      memoryBar: document.querySelector('.memory-bar'),
      btn2nd: document.getElementById('btn-2nd'),
      btnHyp: document.getElementById('btn-hyp'),
      dualKeys: document.querySelectorAll('.key--dual'),
      trigKeys: document.querySelectorAll('.key--trig')
    };

    this.init();
  }

  init() {
    this.loadTheme();
    this.bindEvents();
    this.updateDynamicKeyLabels();
    this.renderIndicators();
    this.renderDisplay();
    this.renderHistory();
  }

  /**
   * Registra los eventos aplicando el patrón de Delegación de Eventos.
   */
  bindEvents() {
    this.dom.keypad.addEventListener('click', (event) => {
      const btn = event.target.closest('button.key');
      if (!btn) return;
      this.handleKeyAction(btn);
    });

    this.dom.memoryBar.addEventListener('click', (event) => {
      const btn = event.target.closest('button.mem-btn');
      if (!btn) return;
      this.handleMemory(btn.dataset.mem);
    });

    this.dom.angleBtn.addEventListener('click', () => this.cycleAngleMode());
    this.dom.themeBtn.addEventListener('click', () => this.toggleTheme());
    this.dom.historyToggleBtn.addEventListener('click', () => this.toggleHistoryPanel());
    this.dom.clearHistoryBtn.addEventListener('click', () => {
      this.history.clear();
      this.renderHistory();
    });

    this.dom.historyList.addEventListener('click', (event) => {
      const item = event.target.closest('.history-item');
      if (!item) return;
      this.insertFromHistory(item.dataset.result);
    });

    document.addEventListener('keydown', (event) => this.handleKeyboard(event));
  }

  /* -------------------- Lógica de acciones de teclado -------------------- */

  handleKeyAction(btn) {
    const action = btn.dataset.action;

    if (this.hasError && action !== 'clear-all') {
      this.clearAll();
    }

    switch (action) {
      case 'toggle-2nd':
        this.isSecond = !this.isSecond;
        this.updateDynamicKeyLabels();
        this.renderIndicators();
        break;

      case 'toggle-hyp':
        this.isHyperbolic = !this.isHyperbolic;
        this.updateDynamicKeyLabels();
        this.renderIndicators();
        break;

      case 'clear-all':
        this.clearAll();
        break;

      case 'backspace':
        this.backspace();
        break;

      case 'insert': {
        const val = btn.classList.contains('key--dual')
          ? (this.isSecond ? btn.dataset.secondaryVal : btn.dataset.primaryVal)
          : btn.dataset.value;
        this.appendToken(val);
        break;
      }

      case 'operator':
        this.appendOperator(btn.dataset.value);
        break;

      case 'postfix':
        this.appendOperator(btn.dataset.value);
        break;

      case 'power-or-base2':
        if (this.isSecond) {
          this.appendToken(btn.dataset.secondaryVal); // "2^("
        } else {
          this.appendOperator(btn.dataset.primaryVal); // "^"
        }
        break;

      case 'exp-or-floor':
        if (this.isSecond) {
          this.appendFunction(btn.dataset.secondaryVal); // "floor("
        } else {
          this.appendOperator(btn.dataset.primaryVal);   // "E"
        }
        break;

      case 'func': {
        const val = btn.classList.contains('key--dual')
          ? (this.isSecond ? btn.dataset.secondaryVal : btn.dataset.primaryVal)
          : btn.dataset.value;
        this.appendFunction(val);
        break;
      }

      case 'power-shortcut': {
        const val = this.isSecond ? btn.dataset.secondaryVal : btn.dataset.primaryVal;
        this.appendOperator(val);
        break;
      }

      case 'reciprocal':
        if (this.isSecond) {
          this.appendFunction('abs(');
        } else {
          this.applyReciprocal();
        }
        break;

      case 'percent-or-rand':
        if (this.isSecond) {
          const rnd = Number(Math.random().toFixed(6));
          this.appendToken(String(rnd));
        } else {
          this.appendOperator('%');
        }
        break;

      case 'ans':
        this.appendToken(MathEngine.formatResult(this.lastAnswer));
        break;

      case 'toggle-sign':
        this.toggleSign();
        break;

      case 'evaluate':
        this.evaluate();
        break;
    }
  }

  /**
   * Inserta dígitos, constantes o paréntesis.
   */
  appendToken(value) {
    if (this.justEvaluated) {
      this.expression = '';
      this.justEvaluated = false;
    }

    // Impedir múltiples puntos decimales en un mismo operando numérico
    if (value === '.') {
      const lastSegment = this.expression.split(/[+\-−×÷^() ]/).pop();
      if (lastSegment && lastSegment.includes('.')) return;
      if (!lastSegment) {
        this.expression += '0.';
        this.currentDisplay = this.expression;
        this.renderDisplay();
        return;
      }
    }

    this.expression += value;
    this.currentDisplay = this.expression;
    this.renderDisplay();
  }

  /**
   * Inserta operadores binarios, postfijos o notación científica (E),
   * continuando desde el resultado previo si se acaba de evaluar.
   */
  appendOperator(op) {
    if (this.justEvaluated) {
      this.expression = MathEngine.formatResult(this.lastAnswer);
      this.justEvaluated = false;
    }

    if (!this.expression && op !== '−') {
      this.expression = '0';
    }

    const binaryOps = ['+', '−', '×', '÷', '^'];
    const lastChar = this.expression.slice(-1);

    // Permitir signo negativo unario tras ×, ÷, ^ o E (ej. 2^−3, 5×−2, 1.5E−4)
    const allowUnaryMinus = op === '−' && ['×', '÷', '^', 'E', '('].includes(lastChar);

    if (!allowUnaryMinus && binaryOps.includes(op) && binaryOps.includes(lastChar)) {
      this.expression = this.expression.slice(0, -1) + op;
    } else {
      this.expression += op;
    }

    this.currentDisplay = this.expression;
    this.renderDisplay();
  }

  /**
   * Inserta una función (ej. "sin(") o el operador binario " mod ".
   */
  appendFunction(fnStr) {
    if (fnStr.trim() === 'mod') {
      this.appendOperator(' mod ');
      return;
    }

    if (this.justEvaluated) {
      this.expression = '';
      this.justEvaluated = false;
    }

    this.expression += fnStr;
    this.currentDisplay = this.expression;
    this.renderDisplay();
  }

  /**
   * Envuelve la expresión actual como inverso multiplicativo: 1/(expr).
   */
  applyReciprocal() {
    if (this.justEvaluated) {
      this.expression = `1/(${MathEngine.formatResult(this.lastAnswer)})`;
      this.justEvaluated = false;
    } else if (!this.expression) {
      this.expression = '1/(';
    } else {
      this.expression = `1/(${this.expression})`;
    }
    this.currentDisplay = this.expression;
    this.renderDisplay();
  }

  /**
   * Alterna el signo de la expresión o del resultado recién calculado.
   */
  toggleSign() {
    if (this.justEvaluated) {
      const inverted = -this.lastAnswer;
      this.lastAnswer = inverted;
      this.expression = MathEngine.formatResult(inverted);
      this.currentDisplay = this.expression;
      this.justEvaluated = false;
      this.renderDisplay();
      return;
    }

    if (!this.expression) {
      this.expression = '−';
    } else if (this.expression.startsWith('−') || this.expression.startsWith('-')) {
      this.expression = this.expression.slice(1);
    } else {
      this.expression = `−(${this.expression})`;
    }

    this.currentDisplay = this.expression || '0';
    this.renderDisplay();
  }

  /**
   * Elimina el último carácter o el token de función completo (ej. "asin(").
   */
  backspace() {
    if (this.justEvaluated) {
      this.clearAll();
      return;
    }

    if (!this.expression) return;

    const fnMatch = this.expression.match(/([a-z]+\d*\(| mod )$/i);
    if (fnMatch) {
      this.expression = this.expression.slice(0, -fnMatch[0].length);
    } else {
      this.expression = this.expression.slice(0, -1);
    }

    this.currentDisplay = this.expression || '0';
    this.renderDisplay();
  }

  /**
   * Limpia la expresión actual y restablece la pantalla.
   */
  clearAll() {
    this.expression = '';
    this.currentDisplay = '0';
    this.justEvaluated = false;
    this.hasError = false;
    this.dom.exprDisplay.textContent = '';
    this.renderDisplay();
  }

  /**
   * Solicita la evaluación a MathEngine, muestra el resultado y lo guarda en el historial.
   */
  evaluate() {
    if (!this.expression.trim()) return;

    const angleMode = this.angleModes[this.angleModeIndex];
    const originalExpr = this.expression;

    try {
      const numericResult = MathEngine.evaluate(originalExpr, angleMode);
      const formatted = MathEngine.formatResult(numericResult);

      this.lastAnswer = numericResult;
      this.hasAnswer = true;
      this.currentDisplay = formatted;
      this.dom.exprDisplay.textContent = `${originalExpr} =`;
      this.justEvaluated = true;
      this.hasError = false;

      this.history.add(originalExpr, formatted);
      this.renderHistory();
      this.renderDisplay(true);
    } catch (err) {
      this.hasError = true;
      this.justEvaluated = false;
      this.currentDisplay = `Error: ${err.message}`;
      this.dom.exprDisplay.textContent = originalExpr;
      this.renderDisplay(true);
    }
  }

  /* -------------------- Gestión de Memoria -------------------- */

  handleMemory(cmd) {
    const getCurrentNumber = () => {
      if (this.hasError) return 0;
      if (this.justEvaluated) return this.lastAnswer;
      if (!this.expression) return 0;
      try {
        return MathEngine.evaluate(this.expression, this.angleModes[this.angleModeIndex]);
      } catch {
        return 0;
      }
    };

    switch (cmd) {
      case 'MC':
        this.memory = 0;
        break;
      case 'MR':
        this.appendToken(MathEngine.formatResult(this.memory));
        break;
      case 'MS':
        this.memory = getCurrentNumber();
        break;
      case 'M+':
        this.memory += getCurrentNumber();
        break;
      case 'M-':
        this.memory -= getCurrentNumber();
        break;
    }

    this.renderIndicators();
  }

  /* -------------------- Controles de Modo, Tema e Historial -------------------- */

  cycleAngleMode() {
    this.angleModeIndex = (this.angleModeIndex + 1) % this.angleModes.length;
    const mode = this.angleModes[this.angleModeIndex];
    this.dom.angleBtn.textContent = mode;
    this.dom.angleBtn.setAttribute('aria-label', `Cambiar unidad angular, actual ${mode}`);
    this.renderIndicators();
  }

  /**
   * Actualiza etiquetas dinámicas según los modificadores 2nd y HYP.
   */
  updateDynamicKeyLabels() {
    this.dom.dualKeys.forEach((btn) => {
      btn.textContent = this.isSecond ? btn.dataset.secondaryLabel : btn.dataset.primaryLabel;
    });

    this.dom.trigKeys.forEach((btn) => {
      const base = btn.dataset.trig;
      const hypSuffix = this.isHyperbolic ? 'h' : '';
      const fnName = `${this.isSecond ? 'a' : ''}${base}${hypSuffix}`;
      const label = this.isSecond ? `${base}${hypSuffix}⁻¹` : `${base}${hypSuffix}`;

      btn.dataset.value = `${fnName}(`;
      btn.textContent = label;
    });

    this.dom.btn2nd.classList.toggle('is-active', this.isSecond);
    this.dom.btn2nd.setAttribute('aria-pressed', String(this.isSecond));
    this.dom.btnHyp.classList.toggle('is-active', this.isHyperbolic);
    this.dom.btnHyp.setAttribute('aria-pressed', String(this.isHyperbolic));
  }

  renderIndicators() {
    const mode = this.angleModes[this.angleModeIndex];
    this.dom.indAngle.textContent = mode;
    this.dom.ind2nd.classList.toggle('indicator--warn', this.isSecond);
    this.dom.indHyp.classList.toggle('indicator--warn', this.isHyperbolic);
    this.dom.indMem.classList.toggle('indicator--active', this.memory !== 0);
  }

  renderDisplay(keepExprLine = false) {
    const resEl = this.dom.resDisplay;
    resEl.textContent = this.currentDisplay;

    if (!keepExprLine) {
      this.dom.exprDisplay.textContent = this.hasAnswer
        ? `Ans = ${MathEngine.formatResult(this.lastAnswer)}`
        : '';
    }

    resEl.classList.toggle('display-result--error', this.hasError);
    resEl.classList.toggle(
      'display-result--compact',
      !this.hasError && this.currentDisplay.length > 13 && this.currentDisplay.length <= 20
    );
    resEl.classList.toggle(
      'display-result--small',
      !this.hasError && this.currentDisplay.length > 20
    );

    resEl.scrollLeft = resEl.scrollWidth;
  }

  renderHistory() {
    const items = this.history.getAll();
    const list = this.dom.historyList;

    if (items.length === 0) {
      list.innerHTML = '<li class="history-empty">Aún no hay operaciones registradas.</li>';
      return;
    }

    // Inserción segura con textContent para evitar vulnerabilidades XSS
    list.innerHTML = '';
    const fragment = document.createDocumentFragment();

    items.forEach((entry) => {
      const li = document.createElement('li');
      li.className = 'history-item';
      li.dataset.result = entry.result;
      li.title = 'Haz clic para reutilizar este resultado';

      const exprSpan = document.createElement('span');
      exprSpan.className = 'history-item__expr';
      exprSpan.textContent = `${entry.expression} =`;

      const resSpan = document.createElement('span');
      resSpan.className = 'history-item__res';
      resSpan.textContent = entry.result;

      li.append(exprSpan, resSpan);
      fragment.appendChild(li);
    });

    list.appendChild(fragment);
  }

  insertFromHistory(resultVal) {
    if (this.hasError) this.clearAll();
    this.appendToken(resultVal);
  }

  toggleHistoryPanel() {
    const isHidden = this.dom.historyPanel.classList.toggle('is-hidden');
    this.dom.historyToggleBtn.setAttribute('aria-expanded', String(!isHidden));
  }

  loadTheme() {
    try {
      const savedTheme = localStorage.getItem('scicalc_theme') || 'dark';
      document.documentElement.setAttribute('data-theme', savedTheme);
      this.dom.themeBtn.innerHTML = savedTheme === 'dark' ? '&#9728;' : '&#9790;';
    } catch {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }

  toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    this.dom.themeBtn.innerHTML = next === 'dark' ? '&#9728;' : '&#9790;';
    try {
      localStorage.setItem('scicalc_theme', next);
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }

  /* -------------------- Soporte de Teclado Físico -------------------- */

  handleKeyboard(event) {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const keyMap = {
      'Enter': 'Enter',
      '=': 'Enter',
      'Escape': 'Escape',
      'Backspace': 'Backspace',
      '/': '/',
      '*': '*',
      '-': '-',
      '+': '+',
      '^': '^',
      '(': '(',
      ')': ')',
      '!': '!',
      '%': '%',
      '.': '.',
      ',': '.'
    };

    const mappedKey = /^[0-9]$/.test(key) ? key : keyMap[key];
    if (!mappedKey) return;

    event.preventDefault();

    const btn = this.dom.keypad.querySelector(`button[data-key="${CSS.escape(mappedKey)}"]`);
    if (btn) {
      btn.classList.add('is-pressed');
      setTimeout(() => btn.classList.remove('is-pressed'), 120);
      this.handleKeyAction(btn);
    }
  }
}

// Inicialización al completarse la carga del árbol DOM
document.addEventListener('DOMContentLoaded', () => {
  window.sciCalc = new ScientificCalculator();
});
