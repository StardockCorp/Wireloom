/**
 * Wireloom parser — recursive-descent, token-driven.
 *
 * Consumes a tokenized source stream and produces a {@link Document}
 * conforming to ast.ts. Errors are always {@link WireloomError} with
 * line/column information.
 */

import type {
  AnnotationNode,
  AnnotationSide,
  Attribute,
  AttributePair,
  AttributeValue,
  AvatarNode,
  BackButtonNode,
  BreadcrumbNode,
  ButtonNode,
  CellNode,
  TabBarNode,
  TabItemNode,
  ChartNode,
  CheckboxNode,
  ChipNode,
  ColNode,
  ColWidth,
  RowHeight,
  ComboNode,
  ContainerChild,
  CrumbNode,
  DividerNode,
  Document,
  FooterNode,
  GridNode,
  HeaderNode,
  IconNode,
  ImageNode,
  InputNode,
  ItemNode,
  KvNode,
  ListNode,
  MenubarNode,
  MenuChild,
  MenuItemNode,
  MenuNode,
  NavbarNode,
  NavbarSlotNode,
  PanelNode,
  ProgressNode,
  RadioNode,
  ResourceBarNode,
  ResourceNode,
  RowNode,
  SectionNode,
  SegmentedNode,
  SegmentNode,
  SeparatorNode,
  SheetNode,
  SheetPlacement,
  SliderNode,
  SlotFooterNode,
  SlotNode,
  SourcePosition,
  SpacerNode,
  SpinnerNode,
  StatNode,
  StatsNode,
  StatusNode,
  TabNode,
  TabsNode,
  TextNode,
  ToggleNode,
  TreeNode_,
  TreeItemNode,
  WindowChild,
  WindowNode,
} from './ast.js';
import { WireloomError } from './errors.js';
import { tokenize, type Token, type TokenKind } from './lexer.js';

// ---------------------------------------------------------------------------
// Attribute rule system
// ---------------------------------------------------------------------------

type AttrSpec =
  | { kind: 'string' }
  | { kind: 'stringOrIdent' }
  | { kind: 'number'; units?: 'px'; minExclusive?: number }
  | { kind: 'range' }
  | { kind: 'ident' }
  | { kind: 'enum'; values: readonly string[] };

interface AttrRules {
  attrs: Record<string, AttrSpec>;
  flags: string[];
}

const WEIGHT_VALUES = ['light', 'regular', 'semibold', 'bold'] as const;
const SIZE_VALUES = ['small', 'regular', 'large'] as const;
const ALIGN_VALUES = ['left', 'center', 'right'] as const;
const JUSTIFY_VALUES = ['start', 'between', 'around', 'end'] as const;
const INPUT_TYPE_VALUES = ['text', 'password', 'email', 'search'] as const;
const ACCENT_VALUES = [
  'research',
  'military',
  'industry',
  'wealth',
  'approval',
  'warning',
  'danger',
  'success',
] as const;

/**
 * Compatibility aliases for strategy-game domain names that exist in the icon
 * library (`influence`, `computation`) so authors do not trip on icon-vs-accent
 * vocabulary drift. Normalized to canonical accent values in the AST.
 */
const ACCENT_ALIASES: Record<string, (typeof ACCENT_VALUES)[number]> = {
  influence: 'approval',
  compute: 'research',
  computation: 'research',
};
/**
 * Unified state enum for slots and cells. Covers tier/lifecycle UIs —
 * e.g. Matrix sectors (locked/available/purchased/maxed) and Oligarchy
 * investments (growing/ripe/withering/cashed). Kept as a single enum so
 * authors don't have to remember which states apply to which primitive.
 */
const STATE_VALUES = [
  'locked',
  'available',
  'active',
  'purchased',
  'maxed',
  'growing',
  'ripe',
  'withering',
  'cashed',
] as const;
const CHART_KIND_VALUES = ['bar', 'line', 'pie'] as const;
const ANNOTATION_SIDE_VALUES = ['left', 'right', 'top', 'bottom'] as const;
const AVATAR_SIZE_VALUES = ['small', 'medium', 'large'] as const;
const STATUS_KIND_VALUES = ['success', 'info', 'warning', 'error'] as const;
const SHEET_POSITION_VALUES = ['bottom', 'center'] as const;

/** Spec for the universal `id="…"` attribute, accepted on every primitive. */
const UNIVERSAL_ID_SPEC: AttrSpec = { kind: 'string' };

const ATTR_RULES: Record<string, AttrRules> = {
  window: {
    attrs: {
      width: { kind: 'number', units: 'px', minExclusive: 0 },
      height: { kind: 'number', units: 'px', minExclusive: 0 },
    },
    flags: [],
  },
  header: { attrs: {}, flags: ['large'] },
  footer: { attrs: {}, flags: [] },
  navbar: { attrs: {}, flags: [] },
  leading: { attrs: {}, flags: [] },
  center: { attrs: {}, flags: [] },
  trailing: { attrs: {}, flags: [] },
  sheet: {
    attrs: {
      position: { kind: 'enum', values: SHEET_POSITION_VALUES },
      title: { kind: 'string' },
    },
    flags: [],
  },
  panel: { attrs: {}, flags: [] },
  section: {
    attrs: {
      badge: { kind: 'string' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  tabs: { attrs: {}, flags: [] },
  tab: {
    attrs: { badge: { kind: 'string' } },
    flags: ['active'],
  },
  tabbar: { attrs: {}, flags: [] },
  tabitem: {
    attrs: {
      icon: { kind: 'stringOrIdent' },
      badge: { kind: 'string' },
    },
    flags: ['selected', 'disabled'],
  },
  row: {
    attrs: {
      align: { kind: 'enum', values: ALIGN_VALUES },
      justify: { kind: 'enum', values: JUSTIFY_VALUES },
    },
    flags: [],
  },
  spacer: { attrs: {}, flags: [] },
  col: {
    attrs: {
      justify: { kind: 'enum', values: JUSTIFY_VALUES },
    },
    flags: [],
  },
  field: {
    attrs: {
      justify: { kind: 'enum', values: JUSTIFY_VALUES },
    },
    flags: [],
  },
  list: { attrs: {}, flags: [] },
  item: { attrs: {}, flags: ['chevron'] },
  slot: {
    attrs: {
      state: { kind: 'enum', values: STATE_VALUES },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['active', 'chevron'],
  },
  slotFooter: { attrs: {}, flags: [] },
  grid: {
    attrs: {
      cols: { kind: 'number' },
      rows: { kind: 'number' },
    },
    flags: [],
  },
  cell: {
    attrs: {
      row: { kind: 'number' },
      col: { kind: 'number' },
      state: { kind: 'enum', values: STATE_VALUES },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  resourcebar: { attrs: {}, flags: [] },
  resource: {
    attrs: {
      name: { kind: 'string' },
      value: { kind: 'string' },
      icon: { kind: 'stringOrIdent' },
    },
    flags: [],
  },
  stats: { attrs: {}, flags: [] },
  stat: {
    attrs: {
      icon: { kind: 'stringOrIdent' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['bold', 'muted'],
  },
  text: {
    attrs: {
      weight: { kind: 'enum', values: WEIGHT_VALUES },
      size: { kind: 'enum', values: SIZE_VALUES },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['bold', 'italic', 'muted'],
  },
  button: {
    attrs: {
      badge: { kind: 'string' },
      icon: { kind: 'stringOrIdent' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['primary', 'disabled'],
  },
  backbutton: {
    attrs: {},
    flags: ['disabled'],
  },
  input: {
    attrs: {
      placeholder: { kind: 'string' },
      type: { kind: 'enum', values: INPUT_TYPE_VALUES },
    },
    flags: ['disabled'],
  },
  combo: {
    attrs: {
      value: { kind: 'string' },
      options: { kind: 'string' },
    },
    flags: ['disabled'],
  },
  slider: {
    attrs: {
      range: { kind: 'range' },
      value: { kind: 'number' },
      label: { kind: 'string' },
    },
    flags: ['disabled'],
  },
  kv: {
    attrs: {
      weight: { kind: 'enum', values: WEIGHT_VALUES },
      size: { kind: 'enum', values: SIZE_VALUES },
      icon: { kind: 'stringOrIdent' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['bold', 'italic', 'muted'],
  },
  image: {
    attrs: {
      label: { kind: 'string' },
      width: { kind: 'number' },
      height: { kind: 'number' },
    },
    flags: [],
  },
  icon: {
    attrs: {
      name: { kind: 'stringOrIdent' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  divider: { attrs: {}, flags: [] },
  progress: {
    attrs: {
      value: { kind: 'number' },
      max: { kind: 'number' },
      label: { kind: 'string' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  chart: {
    attrs: {
      kind: { kind: 'enum', values: CHART_KIND_VALUES },
      label: { kind: 'string' },
      width: { kind: 'number' },
      height: { kind: 'number' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  annotation: {
    attrs: {
      target: { kind: 'string' },
      position: { kind: 'enum', values: ANNOTATION_SIDE_VALUES },
    },
    flags: [],
  },
  tree: { attrs: {}, flags: [] },
  treeNode: {
    attrs: { icon: { kind: 'stringOrIdent' } },
    flags: ['collapsed', 'selected'],
  },
  checkbox: {
    attrs: {},
    flags: ['checked', 'disabled', 'label-right'],
  },
  radio: {
    attrs: { group: { kind: 'string' } },
    flags: ['selected', 'disabled', 'label-right'],
  },
  toggle: {
    attrs: {},
    flags: ['on', 'off', 'disabled', 'label-right'],
  },
  menubar: { attrs: {}, flags: [] },
  menu: { attrs: {}, flags: [] },
  menuitem: {
    attrs: { shortcut: { kind: 'string' } },
    flags: ['disabled'],
  },
  separator: { attrs: {}, flags: [] },
  chip: {
    attrs: {
      icon: { kind: 'stringOrIdent' },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: ['closable', 'selected'],
  },
  avatar: {
    attrs: {
      size: { kind: 'enum', values: AVATAR_SIZE_VALUES },
      accent: { kind: 'enum', values: ACCENT_VALUES },
    },
    flags: [],
  },
  breadcrumb: { attrs: {}, flags: [] },
  crumb: {
    attrs: { icon: { kind: 'stringOrIdent' } },
    flags: [],
  },
  spinner: { attrs: {}, flags: [] },
  status: {
    attrs: {
      kind: { kind: 'enum', values: STATUS_KIND_VALUES },
    },
    flags: [],
  },
  segmented: { attrs: {}, flags: [] },
  segment: {
    attrs: {},
    flags: ['selected', 'disabled'],
  },
};

const VALID_PRIMITIVES = new Set([
  ...Object.keys(ATTR_RULES).filter((k) => k !== 'treeNode' && k !== 'slotFooter'),
  'node',
  'badge',
]);

/** Primitives allowed as direct children of a general container (panel/section/row/col/slot/header/footer). */
const CONTAINER_CHILD_PRIMITIVES = new Set([
  'panel',
  'section',
  'tabs',
  'row',
  'col',
  'field',
  'list',
  'slot',
  'grid',
  'resourcebar',
  'stats',
  'text',
  'button',
  'backbutton',
  'input',
  'combo',
  'slider',
  'kv',
  'image',
  'icon',
  'divider',
  'progress',
  'chart',
  'tree',
  'menubar',
  'menu',
  'breadcrumb',
  'checkbox',
  'radio',
  'toggle',
  'chip',
  'badge',
  'avatar',
  'spinner',
  'status',
  'segmented',
]);

const LIST_CHILD_PRIMITIVES = new Set(['item', 'slot']);

const PRIMITIVE_LIST_HUMAN =
  'window, header, footer, navbar, leading, center, trailing, tabbar, tabitem, sheet, panel, section, tabs, tab, row, col, field, list, item, slot, segmented, segment, grid, cell, resourcebar, resource, stats, stat, text, button, backbutton, input, combo, slider, kv, image, icon, divider, spacer, progress, chart, tree, node, menubar, menu, menuitem, separator, chip, badge, avatar, breadcrumb, crumb, spinner, status';

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export function parse(source: string): Document {
  const tokens = tokenize(source);
  const lines = source.split(/\r\n|\r|\n/).length;
  const parser = new Parser(tokens);
  return parser.parseDocument(lines);
}

class Parser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parseDocument(sourceLines: number): Document {
    if (this.peek().kind === 'eof') {
      return { kind: 'document', sourceLines };
    }

    const head = this.peek();
    if (head.kind !== 'ident') {
      throw new WireloomError(
        `expected root "window" node, got ${describeToken(head)}`,
        head.line,
        head.column,
      );
    }
    if (head.identValue !== 'window') {
      throw new WireloomError(
        `root node must be "window", got "${head.identValue ?? head.raw}"`,
        head.line,
        head.column,
      );
    }

    const root = this.parseWindow();

    // After the window, any number of annotations may follow as siblings.
    const annotations: AnnotationNode[] = [];
    while (this.peek().kind === 'ident') {
      const tok = this.peek();
      const name = tok.identValue ?? tok.raw;
      if (name === 'annotation') {
        annotations.push(this.parseAnnotation());
        continue;
      }
      if (name === 'window') {
        throw new WireloomError(
          'only one root "window" node is allowed',
          tok.line,
          tok.column,
        );
      }
      throw new WireloomError(
        `unexpected "${name}" after "window" — only "annotation" may follow`,
        tok.line,
        tok.column,
      );
    }

    if (this.peek().kind !== 'eof') {
      const extra = this.peek();
      throw new WireloomError(
        'only one root "window" node is allowed',
        extra.line,
        extra.column,
      );
    }

    const doc: Document = { kind: 'document', root, sourceLines };
    if (annotations.length > 0) doc.annotations = annotations;
    return doc;
  }

  // --- Annotation -----------------------------------------------------------

  private parseAnnotation(): AnnotationNode {
    const head = this.consume();
    const position = positionOf(head);
    const body = this.expectKind(
      'string',
      '"annotation" requires a label string (e.g., annotation "Power Button" target="power-btn" position=right)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('annotation');
    this.parseLeafTerminator('annotation', head);

    const target = getAttrStringValue(attributes, 'target');
    if (target === undefined || target === '') {
      throw new WireloomError(
        '"annotation" requires target="…" referencing an id in the window (e.g., annotation "Power" target="power-btn" position=right)',
        head.line,
        head.column,
      );
    }
    const sideRaw = getAttrIdentValue(attributes, 'position');
    if (sideRaw === undefined) {
      throw new WireloomError(
        '"annotation" requires position=left|right|top|bottom (explicit placement — no default)',
        head.line,
        head.column,
      );
    }
    const side = sideRaw as AnnotationSide;

    return { kind: 'annotation', target, side, body, attributes, position };
  }

  // --- Window ---------------------------------------------------------------

  private parseWindow(): WindowNode {
    const head = this.consume();
    const position = positionOf(head);

    let title: string | undefined;
    if (this.peek().kind === 'string') {
      title = this.consume().stringValue;
    }

    const attributes = this.parseAttributes('window');
    const hasChildren = this.parseTerminator('window', head);
    const children: WindowChild[] = hasChildren ? this.parseWindowChildren() : [];

    // Mobile chrome bands are mutually exclusive — a window should pick either
    // a docked tab bar or a footer, not both. Reporting the error on the
    // second-declared one gives a more useful source location than reporting
    // on `window` itself.
    const tabbar = children.find((c) => c.kind === 'tabbar');
    const footer = children.find((c) => c.kind === 'footer');
    if (tabbar && footer) {
      const later = tabbar.position.line > footer.position.line ? tabbar : footer;
      throw new WireloomError(
        '"tabbar" and "footer" are mutually exclusive in the same window — use one or the other',
        later.position.line,
        later.position.column,
      );
    }

    const node: WindowNode = { kind: 'window', attributes, children, position };
    if (title !== undefined) {
      node.title = title;
    }
    return node;
  }

  private parseWindowChildren(): WindowChild[] {
    const children: WindowChild[] = [];
    let navbarSeen: WindowChild | undefined;
    let headerSeen: WindowChild | undefined;
    let footerSeen: FooterNode | undefined;
    let sawSheet = false;
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      // Capture the source position of the next primitive *before* parsing
      // it, so conflict errors (navbar/header, second sheet) point at the
      // offending keyword rather than wherever the parser advanced to.
      const head = this.peek();
      const name = head.kind === 'ident' ? head.identValue ?? head.raw : '';
      if (name === 'sheet' && sawSheet) {
        throw new WireloomError(
          'only one "sheet" is allowed per "window"',
          head.line,
          head.column,
        );
      }
      if (name === 'panel') {
        const { panel, footer } = this.parseTopLevelPanel();
        children.push(panel);
        if (footer) {
          if (footerSeen) {
            throw new WireloomError(
              'a "window" may contain at most one "footer" block',
              footer.position.line,
              footer.position.column,
            );
          }
          footerSeen = footer;
          children.push(footer);
        }
        continue;
      }
      const child = this.parseWindowChild();
      if (child.kind === 'navbar') {
        if (headerSeen) {
          throw new WireloomError(
            'navbar and header cannot both appear in a window — pick one (they share the chrome band)',
            head.line,
            head.column,
          );
        }
        navbarSeen = child;
      } else if (child.kind === 'header') {
        if (navbarSeen) {
          throw new WireloomError(
            'navbar and header cannot both appear in a window — pick one (they share the chrome band)',
            head.line,
            head.column,
          );
        }
        headerSeen = child;
      } else if (child.kind === 'footer') {
        if (footerSeen) {
          throw new WireloomError(
            'a "window" may contain at most one "footer" block',
            head.line,
            head.column,
          );
        }
        footerSeen = child;
      } else if (child.kind === 'sheet') {
        sawSheet = true;
      }
      children.push(child);
    }
    this.expectKind('dedent', 'children block did not close cleanly');
    return children;
  }

  private parseWindowChild(): WindowChild {
    const head = this.peek();
    if (head.kind !== 'ident') {
      throw new WireloomError(
        `expected a primitive, got ${describeToken(head)}`,
        head.line,
        head.column,
      );
    }
    const name = head.identValue ?? head.raw;
    if (!VALID_PRIMITIVES.has(name)) {
      throw new WireloomError(unknownPrimitiveMessage(name), head.line, head.column);
    }
    if (name === 'window') {
      throw new WireloomError(
        '"window" cannot be nested — only one root "window" is allowed',
        head.line,
        head.column,
      );
    }
    if (name === 'tab') {
      throw new WireloomError(
        '"tab" may only appear inside "tabs"',
        head.line,
        head.column,
      );
    }
    if (name === 'item') {
      throw new WireloomError(
        '"item" may only appear inside "list"',
        head.line,
        head.column,
      );
    }
    if (name === 'cell') {
      throw new WireloomError(
        '"cell" may only appear inside "grid"',
        head.line,
        head.column,
      );
    }
    if (name === 'resource') {
      throw new WireloomError(
        '"resource" may only appear inside "resourcebar"',
        head.line,
        head.column,
      );
    }
    if (name === 'stat') {
      throw new WireloomError(
        '"stat" may only appear inside "stats"',
        head.line,
        head.column,
      );
    }
    if (name === 'node') {
      throw new WireloomError(
        '"node" may only appear inside "tree"',
        head.line,
        head.column,
      );
    }
    if (name === 'menuitem') {
      throw new WireloomError(
        '"menuitem" may only appear inside "menu"',
        head.line,
        head.column,
      );
    }
    if (name === 'separator') {
      throw new WireloomError(
        '"separator" may only appear inside "menu"',
        head.line,
        head.column,
      );
    }
    if (name === 'crumb') {
      throw new WireloomError(
        '"crumb" may only appear inside "breadcrumb"',
        head.line,
        head.column,
      );
    }
    if (name === 'spacer') {
      throw new WireloomError(
        '"spacer" may only appear inside "row", "col", "header", or "footer"',
        head.line,
        head.column,
      );
    }
    if (name === 'leading' || name === 'center' || name === 'trailing') {
      throw new WireloomError(
        `"${name}" may only appear inside "navbar"`,
        head.line,
        head.column,
      );
    }
    if (name === 'tabitem') {
      throw new WireloomError(
        '"tabitem" may only appear inside "tabbar"',
        head.line,
        head.column,
      );
    }
    if (name === 'segment') {
      throw new WireloomError(
        '"segment" may only appear inside "segmented"',
        head.line,
        head.column,
      );
    }
    if (name === 'header') return this.parseHeader();
    if (name === 'footer') return this.parseFooter();
    if (name === 'navbar') return this.parseNavbar();
    if (name === 'tabbar') return this.parseTabBar();
    if (name === 'sheet') return this.parseSheet();
    return this.parseContainerChildNamed(name);
  }

  // --- Header / Footer ------------------------------------------------------

  private parseHeader(): HeaderNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('header');
    const hasChildren = this.parseTerminator('header', head);
    const children = hasChildren ? this.parseChildrenAllowingSpacer() : [];
    return { kind: 'header', attributes, children, position };
  }

  private parseFooter(): FooterNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('footer');
    const hasChildren = this.parseTerminator('footer', head);
    const children = hasChildren ? this.parseChildrenAllowingSpacer() : [];
    return { kind: 'footer', attributes, children, position };
  }

  // --- Navbar ---------------------------------------------------------------

  private parseNavbar(): NavbarNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('navbar');
    const hasChildren = this.parseTerminator('navbar', head);
    if (!hasChildren) {
      throw new WireloomError(
        '"navbar" requires "leading:", "center:", and/or "trailing:" sub-blocks (e.g., navbar:\n  leading:\n    button "Back")',
        head.line,
        head.column,
      );
    }
    const { leading, center, trailing } = this.parseNavbarChildren();
    const node: NavbarNode = { kind: 'navbar', attributes, position };
    if (leading) node.leading = leading;
    if (center) node.center = center;
    if (trailing) node.trailing = trailing;
    return node;
  }

  /**
   * Parse a navbar's child block. `leading:`, `center:`, and `trailing:` are
   * accepted; each may appear at most once. Source order doesn't matter — the
   * renderer always anchors leading on the left, center horizontally centered,
   * and trailing on the right.
   */
  private parseNavbarChildren(): {
    leading: NavbarSlotNode | undefined;
    center: NavbarSlotNode | undefined;
    trailing: NavbarSlotNode | undefined;
  } {
    let leading: NavbarSlotNode | undefined;
    let center: NavbarSlotNode | undefined;
    let trailing: NavbarSlotNode | undefined;
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "leading:", "center:", or "trailing:" inside "navbar", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name === 'leading') {
        if (leading !== undefined) {
          throw new WireloomError(
            '"navbar" may contain at most one "leading:" block',
            head.line,
            head.column,
          );
        }
        leading = this.parseNavbarSlot('leading');
      } else if (name === 'center') {
        if (center !== undefined) {
          throw new WireloomError(
            '"navbar" may contain at most one "center:" block',
            head.line,
            head.column,
          );
        }
        center = this.parseNavbarSlot('center');
      } else if (name === 'trailing') {
        if (trailing !== undefined) {
          throw new WireloomError(
            '"navbar" may contain at most one "trailing:" block',
            head.line,
            head.column,
          );
        }
        trailing = this.parseNavbarSlot('trailing');
      } else {
        throw new WireloomError(
          `"navbar" accepts only "leading:", "center:", or "trailing:" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
    }
    this.expectKind('dedent', 'navbar block did not close cleanly');
    return { leading, center, trailing };
  }

  private parseNavbarSlot(side: 'leading' | 'center' | 'trailing'): NavbarSlotNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes(side);
    const hasChildren = this.parseTerminator(side, head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    const kind =
      side === 'leading'
        ? 'navbarLeading'
        : side === 'center'
          ? 'navbarCenter'
          : 'navbarTrailing';
    return { kind, attributes, children, position };
  }

  // --- TabBar / TabItem -----------------------------------------------------

  private parseTabBar(): TabBarNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('tabbar');
    const hasChildren = this.parseTerminator('tabbar', head);
    const children = hasChildren ? this.parseTabItemChildren() : [];
    return { kind: 'tabbar', attributes, children, position };
  }

  private parseTabItemChildren(): TabItemNode[] {
    const children: TabItemNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "tabitem", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'tabitem') {
        const hint =
          name === 'tab'
            ? ' — use "tabitem" inside "tabbar", or "tabs:" for "tab"'
            : '';
        throw new WireloomError(
          `"tabbar" accepts only "tabitem" children (got "${name}")${hint}`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseTabItem());
    }
    this.expectKind('dedent', 'tabbar block did not close cleanly');
    return children;
  }

  private parseTabItem(): TabItemNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"tabitem" requires a label string (e.g., tabitem "Home" icon="planet")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('tabitem');
    this.parseLeafTerminator('tabitem', head);
    return { kind: 'tabitem', label, attributes, position };
  }

  // --- Sheet ----------------------------------------------------------------

  private parseSheet(): SheetNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('sheet');
    const placementAttr = getAttrIdentValue(attributes, 'position');
    const placement: SheetPlacement =
      placementAttr === 'center' ? 'center' : 'bottom';
    const title = getAttrStringValue(attributes, 'title');
    const hasChildren = this.parseTerminator('sheet', head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    const node: SheetNode = {
      kind: 'sheet',
      placement,
      attributes,
      children,
      position,
    };
    if (title !== undefined) node.title = title;
    return node;
  }

  // --- Container children ---------------------------------------------------

  private parseContainerChildren(): ContainerChild[] {
    const children: ContainerChild[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      children.push(this.parseContainerChild());
    }
    this.expectKind('dedent', 'children block did not close cleanly');
    return children;
  }

  private parseContainerChild(): ContainerChild {
    const head = this.peek();
    if (head.kind !== 'ident') {
      throw new WireloomError(
        `expected a primitive, got ${describeToken(head)}`,
        head.line,
        head.column,
      );
    }
    const name = head.identValue ?? head.raw;
    if (!VALID_PRIMITIVES.has(name)) {
      throw new WireloomError(unknownPrimitiveMessage(name), head.line, head.column);
    }
    if (!CONTAINER_CHILD_PRIMITIVES.has(name)) {
      const reason = placementErrorFor(name);
      throw new WireloomError(reason, head.line, head.column);
    }
    return this.parseContainerChildNamed(name);
  }

  private parseContainerChildNamed(name: string): ContainerChild {
    switch (name) {
      case 'panel':
        return this.parsePanel();
      case 'section':
        return this.parseSection();
      case 'tabs':
        return this.parseTabs();
      case 'row':
        return this.parseRow();
      case 'col':
        return this.parseCol();
      case 'field':
        return this.parseField();
      case 'list':
        return this.parseList();
      case 'slot':
        return this.parseSlot();
      case 'text':
        return this.parseText();
      case 'button':
        return this.parseButton();
      case 'backbutton':
        return this.parseBackButton();
      case 'input':
        return this.parseInput();
      case 'combo':
        return this.parseCombo();
      case 'slider':
        return this.parseSlider();
      case 'kv':
        return this.parseKv();
      case 'image':
        return this.parseImage();
      case 'icon':
        return this.parseIcon();
      case 'divider':
        return this.parseDivider();
      case 'grid':
        return this.parseGrid();
      case 'resourcebar':
        return this.parseResourceBar();
      case 'stats':
        return this.parseStats();
      case 'progress':
        return this.parseProgress();
      case 'chart':
        return this.parseChart();
      case 'tree':
        return this.parseTree();
      case 'menubar':
        return this.parseMenubar();
      case 'menu':
        return this.parseMenu();
      case 'breadcrumb':
        return this.parseBreadcrumb();
      case 'checkbox':
        return this.parseCheckbox();
      case 'radio':
        return this.parseRadio();
      case 'toggle':
        return this.parseToggle();
      case 'chip':
      case 'badge':
        return this.parseChip();
      case 'avatar':
        return this.parseAvatar();
      case 'spinner':
        return this.parseSpinner();
      case 'status':
        return this.parseStatus();
      case 'segmented':
        return this.parseSegmented();
      default: {
        const head = this.peek();
        throw new WireloomError(unknownPrimitiveMessage(name), head.line, head.column);
      }
    }
  }

  // --- Panel / Section / Row / Col ------------------------------------------

  private parsePanel(): PanelNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('panel');
    const hasChildren = this.parseTerminator('panel', head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    return { kind: 'panel', attributes, children, position };
  }

  /**
   * Parse a `panel` that is a direct child of `window`. In this position only,
   * a trailing `footer:` block is accepted as authoring sugar and desugared
   * into a sibling window footer.
   */
  private parseTopLevelPanel(): { panel: PanelNode; footer?: FooterNode } {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('panel');
    const hasChildren = this.parseTerminator('panel', head);
    const { children, footer } = hasChildren
      ? this.parseTopLevelPanelChildren()
      : { children: [] as ContainerChild[], footer: undefined };
    const panel: PanelNode = { kind: 'panel', attributes, children, position };
    return footer ? { panel, footer } : { panel };
  }

  /**
   * Parse children of a top-level `panel`. Accepts normal container children
   * plus an optional trailing `footer:` block, which is normalized to a real
   * window footer by {@link parseTopLevelPanel}.
   */
  private parseTopLevelPanelChildren(): { children: ContainerChild[]; footer?: FooterNode } {
    const children: ContainerChild[] = [];
    let footer: FooterNode | undefined;
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      const name = head.kind === 'ident' ? head.identValue ?? head.raw : undefined;
      if (name === 'footer') {
        if (footer !== undefined) {
          throw new WireloomError(
            'a top-level "panel" may contain at most one trailing "footer" block',
            head.line,
            head.column,
          );
        }
        footer = this.parseFooter();
        continue;
      }
      if (footer !== undefined) {
        throw new WireloomError(
          '"footer" inside a top-level "panel" must be the last child',
          head.line,
          head.column,
        );
      }
      children.push(this.parseContainerChild());
    }
    this.expectKind('dedent', 'children block did not close cleanly');
    return footer ? { children, footer } : { children };
  }

  private parseSection(): SectionNode {
    const head = this.consume();
    const position = positionOf(head);
    const title = this.expectKind(
      'string',
      '"section" requires a title string (e.g., section "Economy":)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('section');
    const hasChildren = this.parseTerminator('section', head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    return { kind: 'section', title, attributes, children, position };
  }

  private parseTabs(): TabsNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('tabs');
    const hasChildren = this.parseTerminator('tabs', head);
    const children = hasChildren ? this.parseTabChildren() : [];
    return { kind: 'tabs', attributes, children, position };
  }

  private parseTabChildren(): TabNode[] {
    const children: TabNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected a "tab" primitive, got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'tab') {
        const hint =
          name === 'tabitem'
            ? ' — use "tab" inside "tabs", or "tabbar:" for "tabitem"'
            : '';
        throw new WireloomError(
          `"tabs" accepts only "tab" children (got "${name}")${hint}`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseTab());
    }
    this.expectKind('dedent', 'tabs block did not close cleanly');
    return children;
  }

  private parseTab(): TabNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"tab" requires a string label (e.g., tab "Government")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('tab');
    this.parseLeafTerminator('tab', head);
    return { kind: 'tab', label, attributes, position };
  }

  private parseRow(): RowNode {
    const head = this.consume();
    const position = positionOf(head);

    let height: RowHeight | undefined;

    // Optional height positional: pixel NUMBER or the bare identifier `fill`.
    // Default is hug-content (omitted). Percent / fr are grammar errors.
    const next = this.peek();
    if (next.kind === 'number') {
      const tok = this.consume();
      const unit = tok.unit ?? 'px';
      if (unit !== 'px') {
        throw new WireloomError(
          `"row" positional height must be a pixel number or "fill"; got "${tok.raw}"`,
          tok.line,
          tok.column,
        );
      }
      height = { kind: 'length', value: tok.numericValue ?? 0, unit: 'px' };
    } else if (next.kind === 'ident' && next.identValue === 'fill') {
      this.consume();
      height = { kind: 'fill' };
    }

    const attributes = this.parseAttributes('row');
    const hasChildren = this.parseTerminator('row', head);
    const children = hasChildren ? this.parseChildrenAllowingSpacer() : [];
    // `align=right|center` packs all children toward one edge; a `spacer` spreads
    // them to both edges. Combining them is contradictory intent, so reject it
    // loudly instead of silently letting the spacer win.
    const alignAttr = getAttrIdentValue(attributes, 'align');
    if (
      (alignAttr === 'right' || alignAttr === 'center') &&
      children.some((c) => c.kind === 'spacer')
    ) {
      throw new WireloomError(
        `"row" cannot combine align=${alignAttr} with a "spacer" child — ` +
          'a spacer already spreads children to both ends; remove one',
        head.line,
        head.column,
      );
    }
    const node: RowNode = { kind: 'row', attributes, children, position };
    if (height !== undefined && height.kind !== 'hug') node.height = height;
    return node;
  }

  /**
   * Parse children for a flex container that accepts `spacer` (flex gap — v0.5).
   * Used by `row`, `col`, and the `header`/`footer` chrome bands. Kept as a separate pass
   * so spacer stays grammar-restricted to these containers without widening the
   * general container-child union (`parseContainerChild` still rejects spacer).
   */
  private parseChildrenAllowingSpacer(): ContainerChild[] {
    const children: ContainerChild[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind === 'ident' && (head.identValue ?? head.raw) === 'spacer') {
        children.push(this.parseSpacer());
        continue;
      }
      children.push(this.parseContainerChild());
    }
    this.expectKind('dedent', 'children block did not close cleanly');
    return children;
  }

  private parseSpacer(): SpacerNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('spacer');
    this.parseLeafTerminator('spacer', head);
    return { kind: 'spacer', attributes, position };
  }

  private parseCol(): ColNode {
    const head = this.consume();
    const position = positionOf(head);

    let width: ColWidth = { kind: 'fill' };

    // Optional width positional: either a pixel NUMBER or the bare identifier
    // `fill`. Percent / fr units are not accepted as a positional — they're
    // grammar errors here, not a silently-different sizing mode.
    const next = this.peek();
    if (next.kind === 'number') {
      const tok = this.consume();
      const unit = tok.unit ?? 'px';
      if (unit !== 'px') {
        throw new WireloomError(
          `"col" positional width must be a pixel number or "fill"; got "${tok.raw}"`,
          tok.line,
          tok.column,
        );
      }
      width = { kind: 'length', value: tok.numericValue ?? 0, unit: 'px' };
    } else if (next.kind === 'ident' && next.identValue === 'fill') {
      this.consume();
      width = { kind: 'fill' };
    }

    const attributes = this.parseAttributes('col');
    const hasChildren = this.parseTerminator('col', head);
    const children = hasChildren ? this.parseChildrenAllowingSpacer() : [];
    return { kind: 'col', width, attributes, children, position };
  }

  /** Compatibility syntax for AI-generated labeled form groups. Canonical AST is a col. */
  private parseField(): ColNode {
    const head = this.consume();
    const position = positionOf(head);
    let labelToken: Token | undefined;
    if (this.peek().kind === 'string') labelToken = this.consume();

    const attributes = this.parseAttributes('field');
    const hasChildren = this.parseTerminator('field', head);
    const children = hasChildren ? this.parseChildrenAllowingSpacer() : [];
    if (labelToken) {
      children.unshift({
        kind: 'text',
        content: labelToken.stringValue ?? '',
        attributes: [],
        position: positionOf(labelToken),
      });
    }
    return { kind: 'col', width: { kind: 'fill' }, attributes, children, position };
  }

  // --- List / Item / Slot ---------------------------------------------------

  private parseList(): ListNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('list');
    const hasChildren = this.parseTerminator('list', head);
    const children = hasChildren ? this.parseListChildren() : [];
    return { kind: 'list', attributes, children, position };
  }

  private parseListChildren(): (ItemNode | SlotNode)[] {
    const children: (ItemNode | SlotNode)[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "item" or "slot", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (!LIST_CHILD_PRIMITIVES.has(name)) {
        const fixHint =
          name === 'kv' || name === 'text' || name === 'row' || name === 'col'
            ? ` — put "${name}" directly in a "section:" or "col:", wrap it in a "slot \\"Title\\":", or use "item \\"…\\"" for bulleted rows`
            : ' — wrap custom content in a "slot \\"Title\\":" or use "item \\"…\\""';
        throw new WireloomError(
          `"list" accepts only "item" or "slot" children (got "${name}")${fixHint}`,
          head.line,
          head.column,
        );
      }
      if (name === 'item') {
        children.push(this.parseItem());
      } else {
        children.push(this.parseSlot());
      }
    }
    this.expectKind('dedent', 'list block did not close cleanly');
    return children;
  }

  private parseItem(): ItemNode {
    const head = this.consume();
    const position = positionOf(head);
    const text = this.expectKind(
      'string',
      '"item" requires a string text argument (e.g., item "Home")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('item');
    this.parseLeafTerminator('item', head);
    return { kind: 'item', text, attributes, position };
  }

  private parseSlot(): SlotNode {
    const head = this.consume();
    const position = positionOf(head);
    const title = this.expectKind(
      'string',
      '"slot" requires a title string (e.g., slot "Colonial Defense Pact":)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('slot');
    const hasChildren = this.parseTerminator('slot', head);
    const { children, slotFooter } = hasChildren
      ? this.parseSlotChildren()
      : { children: [] as ContainerChild[], slotFooter: undefined };
    const node: SlotNode = { kind: 'slot', title, attributes, children, position };
    if (slotFooter) node.slotFooter = slotFooter;
    return node;
  }

  /**
   * Parse children of a `slot`. Accepts standard container children plus an
   * optional trailing `footer:` block (at most one, must be the last child).
   */
  private parseSlotChildren(): { children: ContainerChild[]; slotFooter?: SlotFooterNode } {
    const children: ContainerChild[] = [];
    let slotFooter: SlotFooterNode | undefined;
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      const name = head.kind === 'ident' ? head.identValue ?? head.raw : undefined;
      if (name === 'footer') {
        if (slotFooter !== undefined) {
          throw new WireloomError(
            '"slot" may contain at most one "footer" block',
            head.line,
            head.column,
          );
        }
        slotFooter = this.parseSlotFooter();
        continue;
      }
      // Non-footer child: if a footer is already parsed, that footer wasn't last.
      if (slotFooter !== undefined) {
        throw new WireloomError(
          '"footer" inside "slot" must be the last child',
          head.line,
          head.column,
        );
      }
      children.push(this.parseContainerChild());
    }
    this.expectKind('dedent', 'slot children block did not close cleanly');
    return slotFooter ? { children, slotFooter } : { children };
  }

  private parseSlotFooter(): SlotFooterNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('slotFooter');
    const hasChildren = this.parseTerminator('footer', head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    return { kind: 'slotFooter', attributes, children, position };
  }

  // --- Leaves ---------------------------------------------------------------

  private parseText(): TextNode {
    const head = this.consume();
    const position = positionOf(head);
    const content = this.expectKind(
      'string',
      '"text" requires a string argument (e.g., text "Hello")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('text');
    this.parseLeafTerminator('text', head);
    return { kind: 'text', content, attributes, position };
  }

  private parseButton(): ButtonNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"button" requires a string label (e.g., button "Save")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('button');
    this.parseLeafTerminator('button', head);
    return { kind: 'button', label, attributes, position };
  }

  private parseBackButton(): BackButtonNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"backbutton" requires a parent label string (e.g., backbutton "Notes")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('backbutton');
    this.parseLeafTerminator('backbutton', head);
    return { kind: 'backbutton', label, attributes, position };
  }

  private parseInput(): InputNode {
    const head = this.consume();
    const position = positionOf(head);
    const placeholderToken = this.peek().kind === 'string' ? this.consume() : undefined;
    const attributes = this.parseAttributes('input');
    if (placeholderToken) {
      attributes.unshift({
        kind: 'pair',
        key: 'placeholder',
        value: {
          kind: 'string',
          value: placeholderToken.stringValue ?? '',
          position: positionOf(placeholderToken),
        },
        position: positionOf(placeholderToken),
      });
    }
    this.parseLeafTerminator('input', head);
    return { kind: 'input', attributes, position };
  }

  private parseCombo(): ComboNode {
    const head = this.consume();
    const position = positionOf(head);
    let label: string | undefined;
    if (this.peek().kind === 'string') {
      label = this.consume().stringValue;
    }
    const attributes = this.parseAttributes('combo');
    this.parseLeafTerminator('combo', head);
    const node: ComboNode = { kind: 'combo', attributes, position };
    if (label !== undefined) node.label = label;
    return node;
  }

  private parseSlider(): SliderNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('slider');
    this.parseLeafTerminator('slider', head);
    return { kind: 'slider', attributes, position };
  }

  private parseKv(): KvNode {
    const head = this.consume();
    const position = positionOf(head);
    const labelTok = this.expectKind(
      'string',
      '"kv" requires a label string (e.g., kv "Tax Rate" "30%")',
    );
    const label = labelTok.stringValue ?? '';

    // Common mistake: writing both label and value as a single combined
    // string (e.g., `kv "Tax Rate=30%"`). Detect and emit a targeted hint
    // so the user doesn't have to guess what went wrong.
    if (this.peek().kind !== 'string' && /[=:]/.test(label)) {
      const splitChar = label.includes('=') ? '=' : ':';
      const idx = label.indexOf(splitChar);
      const left = label.slice(0, idx).trim();
      const right = label.slice(idx + 1).trim();
      throw new WireloomError(
        `"kv" needs two separate strings (label, value). Got only "${label}" — if you meant to split on "${splitChar}", try: kv "${left}" "${right}"`,
        labelTok.line,
        labelTok.column,
      );
    }

    const value = this.expectKind(
      'string',
      '"kv" requires a value string after the label (e.g., kv "Tax Rate" "30%")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('kv');
    this.parseLeafTerminator('kv', head);
    return { kind: 'kv', label, value, attributes, position };
  }

  private parseImage(): ImageNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('image');
    this.parseLeafTerminator('image', head);
    return { kind: 'image', attributes, position };
  }

  private parseIcon(): IconNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('icon');
    this.parseLeafTerminator('icon', head);
    return { kind: 'icon', attributes, position };
  }

  private parseDivider(): DividerNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('divider');
    this.parseLeafTerminator('divider', head);
    return { kind: 'divider', attributes, position };
  }

  private parseProgress(): ProgressNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('progress');
    this.parseLeafTerminator('progress', head);
    return { kind: 'progress', attributes, position };
  }

  private parseChart(): ChartNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('chart');
    this.parseLeafTerminator('chart', head);
    return { kind: 'chart', attributes, position };
  }

  // --- Grid / Cell ----------------------------------------------------------

  private parseGrid(): GridNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('grid');
    const cols = getAttrNumberValue(attributes, 'cols');
    const rows = getAttrNumberValue(attributes, 'rows');
    if (cols === undefined || cols < 1) {
      throw new WireloomError(
        '"grid" requires cols=N with N>=1 (e.g., grid cols=5 rows=5:)',
        head.line,
        head.column,
      );
    }
    if (rows === undefined || rows < 1) {
      throw new WireloomError(
        '"grid" requires rows=N with N>=1 (e.g., grid cols=5 rows=5:)',
        head.line,
        head.column,
      );
    }
    const hasChildren = this.parseTerminator('grid', head);
    const children = hasChildren ? this.parseGridChildren() : [];
    return { kind: 'grid', cols, rows, attributes, children, position };
  }

  private parseGridChildren(): CellNode[] {
    const children: CellNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "cell", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'cell') {
        throw new WireloomError(
          `"grid" accepts only "cell" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseCell());
    }
    this.expectKind('dedent', 'grid block did not close cleanly');
    return children;
  }

  private parseCell(): CellNode {
    const head = this.consume();
    const position = positionOf(head);
    let label: string | undefined;
    if (this.peek().kind === 'string') {
      label = this.consume().stringValue;
    }
    const attributes = this.parseAttributes('cell');
    const rowAttr = getAttrNumberValue(attributes, 'row');
    const colAttr = getAttrNumberValue(attributes, 'col');
    const hasChildren = this.parseTerminator('cell', head);
    const children = hasChildren ? this.parseContainerChildren() : [];
    const node: CellNode = { kind: 'cell', attributes, children, position };
    if (label !== undefined) node.label = label;
    if (rowAttr !== undefined) node.row = rowAttr;
    if (colAttr !== undefined) node.col = colAttr;
    return node;
  }

  // --- ResourceBar / Resource ----------------------------------------------

  private parseResourceBar(): ResourceBarNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('resourcebar');
    const hasChildren = this.parseTerminator('resourcebar', head);
    const children = hasChildren ? this.parseResourceChildren() : [];
    return { kind: 'resourcebar', attributes, children, position };
  }

  private parseResourceChildren(): ResourceNode[] {
    const children: ResourceNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "resource", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'resource') {
        throw new WireloomError(
          `"resourcebar" accepts only "resource" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseResource());
    }
    this.expectKind('dedent', 'resourcebar block did not close cleanly');
    return children;
  }

  private parseResource(): ResourceNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('resource');
    const name = getAttrStringValue(attributes, 'name');
    const value = getAttrStringValue(attributes, 'value');
    if (name === undefined) {
      throw new WireloomError(
        '"resource" requires name="…" (e.g., resource name="Credits" value="1,500")',
        head.line,
        head.column,
      );
    }
    if (value === undefined) {
      throw new WireloomError(
        '"resource" requires value="…" (e.g., resource name="Credits" value="1,500")',
        head.line,
        head.column,
      );
    }
    this.parseLeafTerminator('resource', head);
    return { kind: 'resource', name, value, attributes, position };
  }

  // --- Stats / Stat --------------------------------------------------------

  private parseStats(): StatsNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('stats');
    const hasChildren = this.parseTerminator('stats', head);
    const children = hasChildren ? this.parseStatChildren() : [];
    return { kind: 'stats', attributes, children, position };
  }

  private parseStatChildren(): StatNode[] {
    const children: StatNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "stat", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'stat') {
        throw new WireloomError(
          `"stats" accepts only "stat" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseStat());
    }
    this.expectKind('dedent', 'stats block did not close cleanly');
    return children;
  }

  private parseStat(): StatNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"stat" requires a label string (e.g., stat "INT" "4")',
    ).stringValue ?? '';
    const value = this.expectKind(
      'string',
      '"stat" requires a value string after the label (e.g., stat "INT" "4")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('stat');
    this.parseLeafTerminator('stat', head);
    return { kind: 'stat', label, value, attributes, position };
  }

  // --- Tree / node ---------------------------------------------------------

  private parseTree(): TreeNode_ {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('tree');
    const hasChildren = this.parseTerminator('tree', head);
    const children = hasChildren ? this.parseTreeChildren() : [];
    return { kind: 'tree', attributes, children, position };
  }

  private parseTreeChildren(): TreeItemNode[] {
    const children: TreeItemNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "node", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'node') {
        throw new WireloomError(
          `"tree" accepts only "node" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseTreeNode());
    }
    this.expectKind('dedent', 'tree block did not close cleanly');
    return children;
  }

  private parseTreeNode(): TreeItemNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"node" requires a label string (e.g., node "src":)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('treeNode');
    const hasChildren = this.parseTerminator('node', head);
    const children = hasChildren ? this.parseTreeChildren() : [];
    return { kind: 'treeNode', label, attributes, children, position };
  }

  // --- Menubar / Menu ------------------------------------------------------

  private parseMenubar(): MenubarNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('menubar');
    const hasChildren = this.parseTerminator('menubar', head);
    const children = hasChildren ? this.parseMenubarChildren() : [];
    return { kind: 'menubar', attributes, children, position };
  }

  private parseMenubarChildren(): MenuNode[] {
    const children: MenuNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "menu", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'menu') {
        throw new WireloomError(
          `"menubar" accepts only "menu" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseMenu());
    }
    this.expectKind('dedent', 'menubar block did not close cleanly');
    return children;
  }

  private parseMenu(): MenuNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"menu" requires a label string (e.g., menu "File":)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('menu');
    const hasChildren = this.parseTerminator('menu', head);
    const children = hasChildren ? this.parseMenuChildren() : [];
    return { kind: 'menu', label, attributes, children, position };
  }

  private parseMenuChildren(): MenuChild[] {
    const children: MenuChild[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "menuitem", "separator", or "menu", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name === 'menuitem') {
        children.push(this.parseMenuItem());
      } else if (name === 'separator') {
        children.push(this.parseSeparator());
      } else if (name === 'menu') {
        children.push(this.parseMenu());
      } else {
        const hint = name === 'item' ? ' — use "menuitem" inside "menu"' : '';
        throw new WireloomError(
          `"menu" accepts only "menuitem", "separator", or nested "menu" (got "${name}")${hint}`,
          head.line,
          head.column,
        );
      }
    }
    this.expectKind('dedent', 'menu block did not close cleanly');
    return children;
  }

  private parseMenuItem(): MenuItemNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"menuitem" requires a label string (e.g., menuitem "Open…")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('menuitem');
    this.parseLeafTerminator('menuitem', head);
    return { kind: 'menuitem', label, attributes, position };
  }

  private parseSeparator(): SeparatorNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('separator');
    this.parseLeafTerminator('separator', head);
    return { kind: 'separator', attributes, position };
  }

  // --- Breadcrumb / crumb --------------------------------------------------

  private parseBreadcrumb(): BreadcrumbNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('breadcrumb');
    const hasChildren = this.parseTerminator('breadcrumb', head);
    const children = hasChildren ? this.parseBreadcrumbChildren() : [];
    return { kind: 'breadcrumb', attributes, children, position };
  }

  private parseBreadcrumbChildren(): CrumbNode[] {
    const children: CrumbNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "crumb", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'crumb') {
        throw new WireloomError(
          `"breadcrumb" accepts only "crumb" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseCrumb());
    }
    this.expectKind('dedent', 'breadcrumb block did not close cleanly');
    return children;
  }

  private parseCrumb(): CrumbNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"crumb" requires a label string (e.g., crumb "Documents")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('crumb');
    this.parseLeafTerminator('crumb', head);
    return { kind: 'crumb', label, attributes, position };
  }

  // --- Segmented / segment -------------------------------------------------

  private parseSegmented(): SegmentedNode {
    const head = this.consume();
    const position = positionOf(head);
    const attributes = this.parseAttributes('segmented');
    const hasChildren = this.parseTerminator('segmented', head);
    const children = hasChildren ? this.parseSegmentedChildren(head) : [];

    // Exactly one segment may carry `selected`. Multiple is a parse error —
    // the semantic of a segmented control is "pick one of N".
    let selectedCount = 0;
    let firstExtraSelected: SegmentNode | undefined;
    for (const seg of children) {
      if (seg.attributes.some((a) => a.kind === 'flag' && a.flag === 'selected')) {
        selectedCount++;
        if (selectedCount > 1 && firstExtraSelected === undefined) {
          firstExtraSelected = seg;
        }
      }
    }
    if (firstExtraSelected) {
      throw new WireloomError(
        '"segmented" allows at most one "segment" with the "selected" flag; pick exactly one',
        firstExtraSelected.position.line,
        firstExtraSelected.position.column,
      );
    }

    // Zero or one segment is syntactically legal but renders as a degenerate
    // control. Warn so authors notice; don't block rendering.
    if (children.length < 2) {
      // eslint-disable-next-line no-console
      console.warn(
        `wireloom: "segmented" with ${children.length} segment${children.length === 1 ? '' : 's'} at ` +
          `line ${position.line} — at least 2 segments recommended.`,
      );
    }

    return { kind: 'segmented', attributes, children, position };
  }

  private parseSegmentedChildren(containerHead: Token): SegmentNode[] {
    const children: SegmentNode[] = [];
    while (this.peek().kind !== 'dedent' && this.peek().kind !== 'eof') {
      const head = this.peek();
      if (head.kind !== 'ident') {
        throw new WireloomError(
          `expected "segment", got ${describeToken(head)}`,
          head.line,
          head.column,
        );
      }
      const name = head.identValue ?? head.raw;
      if (name !== 'segment') {
        throw new WireloomError(
          `"segmented" accepts only "segment" children (got "${name}")`,
          head.line,
          head.column,
        );
      }
      children.push(this.parseSegment());
    }
    this.expectKind('dedent', 'segmented block did not close cleanly');
    void containerHead;
    return children;
  }

  private parseSegment(): SegmentNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"segment" requires a label string (e.g., segment "Day")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('segment');
    this.parseLeafTerminator('segment', head);
    return { kind: 'segment', label, attributes, position };
  }

  // --- Form controls -------------------------------------------------------

  private parseCheckbox(): CheckboxNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"checkbox" requires a label string (e.g., checkbox "Enable")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('checkbox');
    this.parseLeafTerminator('checkbox', head);
    return { kind: 'checkbox', label, attributes, position };
  }

  private parseRadio(): RadioNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"radio" requires a label string (e.g., radio "Light" group="theme")',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('radio');
    this.parseLeafTerminator('radio', head);
    return { kind: 'radio', label, attributes, position };
  }

  private parseToggle(): ToggleNode {
    const head = this.consume();
    const position = positionOf(head);
    const next = this.peek();
    const isLabelFreeShorthand =
      next.kind === 'ident' &&
      (next.identValue === 'on' ||
        next.identValue === 'off' ||
        next.identValue === 'disabled' ||
        next.identValue === 'label-right');
    const label = isLabelFreeShorthand
      ? ''
      : (this.expectKind(
          'string',
          '"toggle" requires a label string (e.g., toggle "Dark mode" on)',
        ).stringValue ?? '');
    const attributes = this.parseAttributes('toggle');
    this.parseLeafTerminator('toggle', head);
    return { kind: 'toggle', label, attributes, position };
  }

  // --- Chip / badge / avatar -----------------------------------------------

  private parseChip(): ChipNode {
    const head = this.consume();
    const keyword = head.identValue ?? 'chip';
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      `"${keyword}" requires a label string (e.g., ${keyword} "Filter")`,
    ).stringValue ?? '';
    const attributes = this.parseAttributes('chip');
    this.parseLeafTerminator(keyword, head);
    return { kind: 'chip', label, attributes, position };
  }

  private parseAvatar(): AvatarNode {
    const head = this.consume();
    const position = positionOf(head);
    const raw = this.expectKind(
      'string',
      '"avatar" requires an initials string (e.g., avatar "BW")',
    ).stringValue ?? '';
    // Initials are truncated to two characters at render time; preserve the
    // source value in the AST so serialization roundtrips byte-identical.
    const attributes = this.parseAttributes('avatar');
    this.parseLeafTerminator('avatar', head);
    return { kind: 'avatar', initials: raw, attributes, position };
  }

  // --- Spinner / status ----------------------------------------------------

  private parseSpinner(): SpinnerNode {
    const head = this.consume();
    const position = positionOf(head);
    let label: string | undefined;
    if (this.peek().kind === 'string') {
      label = this.consume().stringValue;
    }
    const attributes = this.parseAttributes('spinner');
    this.parseLeafTerminator('spinner', head);
    const node: SpinnerNode = { kind: 'spinner', attributes, position };
    if (label !== undefined) node.label = label;
    return node;
  }

  private parseStatus(): StatusNode {
    const head = this.consume();
    const position = positionOf(head);
    const label = this.expectKind(
      'string',
      '"status" requires a label string (e.g., status "Saved" kind=success)',
    ).stringValue ?? '';
    const attributes = this.parseAttributes('status');
    const kindAttr = getAttrIdentValue(attributes, 'kind');
    if (kindAttr === undefined) {
      throw new WireloomError(
        '"status" requires kind=success|info|warning|error',
        head.line,
        head.column,
      );
    }
    this.parseLeafTerminator('status', head);
    return { kind: 'status', label, attributes, position };
  }

  // --- Attributes / terminators --------------------------------------------

  private parseAttributes(primitive: string): Attribute[] {
    const rules = ATTR_RULES[primitive] ?? { attrs: {}, flags: [] };
    const attrs: Attribute[] = [];

    while (this.peek().kind === 'ident') {
      const keyTok = this.consume();
      const key = keyTok.identValue ?? keyTok.raw;
      const position = positionOf(keyTok);

      if (this.match('equals')) {
        const valueTok = this.consume();
        // `id="…"` is universal — valid on every primitive. Used as the
        // target of `annotation` nodes. No uniqueness check in the parser;
        // layout uses the first match if duplicates are present.
        const spec: AttrSpec | undefined =
          key === 'id' ? UNIVERSAL_ID_SPEC : rules.attrs[key];
        if (spec === undefined) {
          if (primitive === 'col' && key === 'align') {
            throw new WireloomError(
              'unknown attribute "align" on "col" — use "justify=start|between|around|end" on "col", or wrap children in a "row align=..."',
              keyTok.line,
              keyTok.column,
            );
          }
          const suggestion = suggestMatch(key, Object.keys(rules.attrs));
          const hint = suggestion ? `. Did you mean "${suggestion}"?` : '';
          throw new WireloomError(
            `unknown attribute "${key}" on "${primitive}"${hint}`,
            keyTok.line,
            keyTok.column,
          );
        }
        const value = coerceAttributeValue(valueTok, spec, key, primitive);
        const pair: AttributePair = { kind: 'pair', key, value, position };
        attrs.push(pair);
      } else {
        if (!rules.flags.includes(key)) {
          const suggestion = suggestMatch(key, rules.flags);
          const hint = suggestion ? `. Did you mean "${suggestion}"?` : '';
          throw new WireloomError(
            `unknown flag "${key}" on "${primitive}"${hint}`,
            keyTok.line,
            keyTok.column,
          );
        }
        attrs.push({ kind: 'flag', flag: key, position });
      }
    }

    return attrs;
  }

  /** Returns true if a children block follows, false for a leaf. */
  private parseTerminator(primitive: string, headToken: Token): boolean {
    if (this.match('colon')) {
      this.expectKind('newline', `expected newline after "${primitive}:"`);
      if (this.peek().kind !== 'indent') {
        throw new WireloomError(
          `"${primitive}" ends with ":" but has no indented children (for a flex gap in a row, use the "spacer" primitive)`,
          headToken.line,
          headToken.column,
        );
      }
      this.consume(); // indent
      return true;
    }
    this.expectKind('newline', `expected newline after "${primitive}"`);
    return false;
  }

  private parseLeafTerminator(primitive: string, headToken: Token): void {
    if (this.peek().kind === 'colon') {
      throw new WireloomError(
        `"${primitive}" cannot have children`,
        headToken.line,
        headToken.column,
      );
    }
    this.expectKind('newline', `expected newline after "${primitive}"`);
  }

  // --- Token helpers --------------------------------------------------------

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    const tok = this.tokens[idx];
    if (tok !== undefined) return tok;
    const last = this.tokens[this.tokens.length - 1];
    if (last === undefined) {
      throw new WireloomError('empty token stream', 1, 1);
    }
    return last;
  }

  private consume(): Token {
    const tok = this.peek();
    this.pos++;
    return tok;
  }

  private match(kind: TokenKind): Token | null {
    if (this.peek().kind === kind) {
      return this.consume();
    }
    return null;
  }

  private expectKind(kind: TokenKind, message: string): Token {
    const t = this.peek();
    if (t.kind !== kind) {
      throw new WireloomError(message, t.line, t.column);
    }
    return this.consume();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function positionOf(token: Token): SourcePosition {
  return { line: token.line, column: token.column };
}

function getAttrStringValue(attrs: readonly Attribute[], key: string): string | undefined {
  for (const a of attrs) {
    if (a.kind === 'pair' && a.key === key && a.value.kind === 'string') {
      return a.value.value;
    }
  }
  return undefined;
}

function getAttrNumberValue(attrs: readonly Attribute[], key: string): number | undefined {
  for (const a of attrs) {
    if (a.kind === 'pair' && a.key === key && a.value.kind === 'number') {
      return a.value.value;
    }
  }
  return undefined;
}

function getAttrIdentValue(attrs: readonly Attribute[], key: string): string | undefined {
  for (const a of attrs) {
    if (a.kind === 'pair' && a.key === key && a.value.kind === 'identifier') {
      return a.value.value;
    }
  }
  return undefined;
}

function describeToken(token: Token): string {
  switch (token.kind) {
    case 'ident':
      return `identifier "${token.identValue ?? token.raw}"`;
    case 'string':
      return `string ${JSON.stringify(token.stringValue ?? '')}`;
    case 'number':
      return `number ${token.numericValue}`;
    case 'range':
      return `range ${token.rangeMin}-${token.rangeMax}`;
    case 'newline':
      return 'end of line';
    case 'eof':
      return 'end of file';
    case 'indent':
      return 'indentation';
    case 'dedent':
      return 'dedent';
    case 'colon':
      return '":"';
    case 'equals':
      return '"="';
  }
}

function coerceAttributeValue(
  token: Token,
  spec: AttrSpec,
  key: string,
  primitive: string,
): AttributeValue {
  const position = positionOf(token);

  switch (spec.kind) {
    case 'string':
      if (token.kind !== 'string') {
        throw new WireloomError(
          `attribute "${key}" on "${primitive}" expects a string value, got ${describeToken(token)}`,
          token.line,
          token.column,
        );
      }
      return { kind: 'string', value: token.stringValue ?? '', position };

    case 'stringOrIdent':
      if (token.kind === 'string') {
        return { kind: 'string', value: token.stringValue ?? '', position };
      }
      if (token.kind === 'ident') {
        return { kind: 'string', value: token.identValue ?? token.raw, position };
      }
      throw new WireloomError(
        `attribute "${key}" on "${primitive}" expects a string or identifier value, got ${describeToken(token)}`,
        token.line,
        token.column,
      );

    case 'number':
      if (token.kind !== 'number') {
        throw new WireloomError(
          `attribute "${key}" on "${primitive}" expects a number value, got ${describeToken(token)}`,
          token.line,
          token.column,
        );
      }
      {
        const unit = token.unit ?? 'px';
        if (spec.units !== undefined && unit !== spec.units) {
          throw new WireloomError(
            `attribute "${key}" on "${primitive}" must be a pixel number, got "${token.raw}"`,
            token.line,
            token.column,
          );
        }
        const n = token.numericValue ?? NaN;
        if (!Number.isFinite(n)) {
          throw new WireloomError(
            `attribute "${key}" on "${primitive}" must be a finite pixel number, got "${token.raw}"`,
            token.line,
            token.column,
          );
        }
        if (spec.minExclusive !== undefined && n <= spec.minExclusive) {
          throw new WireloomError(
            `attribute "${key}" on "${primitive}" must be a positive pixel number, got "${token.raw}"`,
            token.line,
            token.column,
          );
        }
        return {
          kind: 'number',
          value: n,
          unit,
          position,
        };
      }

    case 'range':
      if (token.kind !== 'range') {
        throw new WireloomError(
          `attribute "${key}" on "${primitive}" expects a range value like "0-100", got ${describeToken(token)}`,
          token.line,
          token.column,
        );
      }
      if ((token.rangeMax ?? 0) <= (token.rangeMin ?? 0)) {
        throw new WireloomError(
          `range must be N-M with M > N, got "${token.rangeMin}-${token.rangeMax}"`,
          token.line,
          token.column,
        );
      }
      return {
        kind: 'range',
        min: token.rangeMin ?? 0,
        max: token.rangeMax ?? 0,
        position,
      };

    case 'ident':
      if (token.kind !== 'ident') {
        throw new WireloomError(
          `attribute "${key}" on "${primitive}" expects an identifier value, got ${describeToken(token)}`,
          token.line,
          token.column,
        );
      }
      return {
        kind: 'identifier',
        value: token.identValue ?? token.raw,
        position,
      };

    case 'enum': {
      if (token.kind !== 'ident') {
        throw new WireloomError(
          `attribute "${key}" on "${primitive}" expects an identifier value, got ${describeToken(token)}`,
          token.line,
          token.column,
        );
      }
      const rawValue = token.identValue ?? token.raw;
      const value = key === 'accent' ? (ACCENT_ALIASES[rawValue] ?? rawValue) : rawValue;
      if (!spec.values.includes(value)) {
        const suggestion = suggestMatch(rawValue, spec.values);
        const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
        throw new WireloomError(
          `"${rawValue}" is not a valid ${key} on "${primitive}" (expected one of: ${spec.values.join(', ')}).${hint}`,
          token.line,
          token.column,
        );
      }
      return { kind: 'identifier', value, position };
    }
  }
}

function placementErrorFor(name: string): string {
  switch (name) {
    case 'tab':
      return '"tab" may only appear inside "tabs"';
    case 'item':
      return '"item" may only appear inside "list"';
    case 'header':
      return '"header" may only appear directly inside "window"';
    case 'footer':
      return '"footer" may only appear directly inside "window" or "slot"';
    case 'navbar':
      return '"navbar" may only appear directly inside "window"';
    case 'leading':
    case 'center':
    case 'trailing':
      return `"${name}" may only appear inside "navbar"`;
    case 'tabbar':
      return '"tabbar" may only appear as a direct child of "window"';
    case 'tabitem':
      return '"tabitem" may only appear inside "tabbar"';
    case 'sheet':
      return '"sheet" may only appear directly inside "window"';
    case 'spacer':
      return '"spacer" may only appear inside "row", "col", "header", or "footer"';
    case 'segment':
      return '"segment" may only appear inside "segmented"';
    case 'window':
      return '"window" cannot be nested';
    case 'cell':
      return '"cell" may only appear inside "grid"';
    case 'resource':
      return '"resource" may only appear inside "resourcebar"';
    case 'stat':
      return '"stat" may only appear inside "stats"';
    case 'node':
      return '"node" may only appear inside "tree"';
    case 'menuitem':
      return '"menuitem" may only appear inside "menu"';
    case 'separator':
      return '"separator" may only appear inside "menu"';
    case 'crumb':
      return '"crumb" may only appear inside "breadcrumb"';
    default:
      return `"${name}" is not allowed here`;
  }
}

const SEMANTIC_PRIMITIVE_HINTS: Record<string, string> = {
  pill: 'use "chip" (or "badge") for standalone pills',
  tag: 'use "chip" (or "badge") for tags and pills',
  label: 'use "text" for labels, or "kv" for label/value pairs',
  heading: 'use "text \\"Title\\" bold size=large" for headings',
  title: 'use "text \\"Title\\" bold size=large" for titles',
  subtitle: 'use "text \\"Subtitle\\" muted" for subtitles',
  caption: 'use "text \\"Caption\\" muted size=small" for captions',
  paragraph: 'use "text" for prose',
  dropdown: 'use "combo" for dropdown selectors',
  select: 'use "combo" for dropdown selectors',
  picker: 'use "combo" for dropdown selectors',
  switch: 'use "toggle" for on/off switches',
  hr: 'use "divider" for horizontal rules',
  rule: 'use "divider" for horizontal rules',
  card: 'use "slot \\"Title\\":" for titled cards or "panel:" for bordered boxes',
  box: 'use "panel:" for bordered containers',
  container: 'use "panel:", "section \\"Title\\":", or "col:"',
  group: 'use "section \\"Title\\":" or "panel:"',
  vstack: 'use "col:" for vertical stacks',
  column: 'use "col:" for columns',
  stack: 'use "col:" (vertical) or "row:" (horizontal)',
  hstack: 'use "row:" for horizontal rows',
  gap: 'use "spacer" inside a "row:", "col:", "header:", or "footer:"',
  space: 'use "spacer" inside a "row:", "col:", "header:", or "footer:"',
  img: 'use "image" for placeholder images',
  photo: 'use "image" for placeholder images',
  progressbar: 'use "progress value=N max=M" for progress bars',
  meter: 'use "progress value=N max=M" for progress bars',
  li: 'use "item \\"…\\"" inside a "list:"',
  div: 'Wireloom does not accept HTML tags — use "panel:", "col:", or "row:"',
  span: 'Wireloom does not accept HTML tags — use "text" or "chip"',
};

function unknownPrimitiveMessage(name: string): string {
  const semanticHint = SEMANTIC_PRIMITIVE_HINTS[name.toLowerCase()];
  if (semanticHint) {
    return `unknown primitive "${name}" — ${semanticHint} (valid: ${PRIMITIVE_LIST_HUMAN})`;
  }
  // Suggestions should only point at source-level keywords; `treeNode` and
  // `slotFooter` are AST-only names that users never write.
  const suggestion = suggestMatch(name, [...VALID_PRIMITIVES]);
  const base = `unknown primitive "${name}" (valid: ${PRIMITIVE_LIST_HUMAN})`;
  return suggestion ? `${base}. Did you mean "${suggestion}"?` : base;
}

/**
 * Returns the closest candidate string to `input` within a small edit-distance
 * threshold, or `undefined` if nothing close enough is found. Used to power
 * "did you mean?" hints in error messages.
 */
export function suggestMatch(input: string, candidates: readonly string[]): string | undefined {
  if (input.length < 2 || candidates.length === 0) return undefined;
  let best: string | undefined;
  let bestDist = Infinity;
  for (const cand of candidates) {
    const d = levenshtein(input, cand);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  // Only offer a suggestion when the edit distance is small relative to the
  // input — prevents noisy suggestions for wildly off inputs.
  const threshold = Math.min(2, Math.floor(input.length / 2));
  if (best !== undefined && bestDist <= threshold) return best;
  return undefined;
}

/** Standard Levenshtein edit distance. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  const curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    prev = [...curr];
  }
  return prev[n] ?? 0;
}
