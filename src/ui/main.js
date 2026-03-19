/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Vue from 'vue';
import Vuex from 'vuex';
import store from './store/Store.js';
import {createHasher} from './url/hasher.js';
import SchemioEditorWebApp from './components/SchemioEditorWebApp.vue';
import Modal from './components/Modal.vue';
import Pagination from './components/Pagination.vue';
import CreateNewSchemeModal from './components/CreateNewSchemeModal.vue';
import EditorEventBus from './components/editor/EditorEventBus';
import { snapshotSvg } from './svgPreview.js';
import { getBoundingBoxOfItems } from './scheme/ItemMath.js';
import { traverseItems } from './scheme/Item.js';
import Dropdown from './components/Dropdown.vue';
import MenuDropdown from './components/MenuDropdown.vue';
import { applySchemePatch, generateSchemePatch, generatePatchIndex, generatePatchStatistic } from './scheme/SchemePatch.js';
import { enrichSchemeWithDefaults } from './scheme/Scheme.js';
import htmlSanitize from '../htmlSanitize.js';
import RichTextEditor from './components/editor/text-editor/RichTextEditor.vue';
import utils from './utils.js';
import {InMemoryCache, LimitedSettingsStorage} from './LimitedSettingsStorage.js'
import { diagramImageExporter } from './diagramExporter.js';
import { compileItemTemplate } from './components/editor/items/ItemTemplate.js';
import ColorPicker from './components/editor/ColorPicker.vue';

window.Schemio = {
    components: {
        Vue, Vuex, Modal, CreateNewSchemeModal, EditorEventBus, SchemioEditorWebApp,
        store, Dropdown, MenuDropdown, Pagination, RichTextEditor, ColorPicker
    },
    utils: {
        getObjectProperty: utils.getObjectProperty,
        createHasher,
        snapshotSvg,
        compileItemTemplate,
        diagramImageExporter,
        getBoundingBoxOfItems,
        traverseItems,
        enrichSchemeWithDefaults,
        htmlSanitize,
        LimitedSettingsStorage,
        InMemoryCache,
    },
    patcher: { applySchemePatch, generateSchemePatch, generatePatchIndex, generatePatchStatistic },
    /**
     *
     * @param {*} querySelector
     * @param {Object} options
     * @param {Object} options.scheme
     * @param {Array}  options.menuOptions - an array of dropdown menu options in the format of [{name: String, iconClass: String, callback: Function}]
     * @param {Boolean} options.editAllowed
     * @param {Boolean} options.userStylesEnabled
     * @param {Object} options.apiClient - API client
     */
    mountSchemioEditorApp(querySelector,  options) {
        if (options.apiClient) {
            store.dispatch('setApiClient', options.apiClient);
        }
        const appComponent = Vue.component('SchemioEditorWebApp', Vue.util.extend({store}, SchemioEditorWebApp));

        const editorId = options.editorId || 'default';

        const vm = new Vue({
            el: querySelector,
            components: { appComponent },
            data: {
                currentScheme: options.scheme || null,
            },
            render(h) {
                return h('appComponent', {
                    props: {
                        editorId          : editorId,
                        scheme            : this.currentScheme,
                        editorMode        : options.editorMode || 'view',
                        editAllowed       : options.editAllowed || false,
                        userStylesEnabled : options.userStylesEnabled || false,
                        menuOptions       : options.menuOptions || [],
                        detectBrowserClose: options.detectBrowserClose || false,
                    },
                    on: {
                        'mode-changed': (mode) => {
                            if (options.onModeChanged) {
                                options.onModeChanged(mode);
                            }
                        },
                        'delete-diagram-requested': (docId) => {
                            if (options.onDeleteDiagram) {
                                options.onDeleteDiagram(docId);
                            }
                        },
                        'scheme-save-requested': (scheme) => {
                            if (options.onSchemeSaveRequested) {
                                options.onSchemeSaveRequested(scheme);
                            }
                        },
                        'scheme-update-requested': (scheme) => {
                            this.currentScheme = scheme;
                        },
                        'new-diagram-requested-for-item': (event) => {
                            if (options.onNewDiagramRequestedForItem) {
                                options.onNewDiagramRequestedForItem(event.item);
                            }
                        }
                    }
                });
            }
        });

        // Listen for selection changes
        if (options.onSelectionChanged) {
            const emitSelection = () => {
                const sc = getSchemeContainer();
                if (sc) options.onSelectionChanged(sc.selectedItems.map(item => ({
                    id: item.id, name: item.name || item.text || item.id, shape: item.shape,
                    meta: item.meta ? { ...item.meta } : {},
                })));
            };
            EditorEventBus.item.selected.any.$on(editorId, emitSelection);
            EditorEventBus.item.deselected.any.$on(editorId, emitSelection);
        }

        // Navigate Vue component tree to find SchemeContainer
        function getSchemeContainer() {
            try {
                const webApp = vm.$children && vm.$children[0];
                if (!webApp || !webApp.$children) return null;
                const editorApp = webApp.$children[0];
                if (!editorApp || !editorApp.$children) return null;
                for (const child of editorApp.$children) {
                    if (child.schemeContainer && child.mode === 'edit') return child.schemeContainer;
                    if (child.interactiveSchemeContainer) return child.interactiveSchemeContainer;
                    if (child.schemeContainer) return child.schemeContainer;
                }
                return null;
            } catch (e) {
                return null;
            }
        }

        return {
            editorId,

            selectItem(itemId) {
                const sc = getSchemeContainer();
                if (!sc) return false;
                const item = sc.findItemById(itemId);
                if (!item) return false;
                sc.selectItem(item, false);
                return true;
            },

            panToItem(itemId) {
                const sc = getSchemeContainer();
                if (!sc) return false;
                const item = sc.findItemById(itemId);
                if (!item) return false;
                // Center the viewport on the item
                const el = vm.$el;
                if (!el) return false;
                const viewW = el.clientWidth;
                const viewH = el.clientHeight;
                const cx = item.area.x + item.area.w / 2;
                const cy = item.area.y + item.area.h / 2;
                const scale = sc.screenTransform.scale;
                sc.screenTransform.x = viewW / 2 - cx * scale;
                sc.screenTransform.y = viewH / 2 - cy * scale;
                EditorEventBus.screenTransformUpdated.$emit(editorId, sc.screenTransform);
                return true;
            },

            selectAndPanToItem(itemId) {
                const selected = this.selectItem(itemId);
                const panned = this.panToItem(itemId);
                return selected || panned;
            },

            getSelectedItems() {
                const sc = getSchemeContainer();
                if (!sc) return [];
                return sc.selectedItems.map(item => ({
                    id: item.id,
                    name: item.name || item.text || item.id,
                    shape: item.shape,
                    meta: item.meta ? { ...item.meta } : {},
                }));
            },

            setItemMeta(itemId, key, value) {
                const sc = getSchemeContainer();
                if (!sc) return false;
                const item = sc.findItemById(itemId);
                if (!item) return false;
                if (!item.meta) item.meta = {};
                item.meta[key] = value;
                return true;
            },

            updateLinkBadges() {
                const sc = getSchemeContainer();
                if (!sc) return;
                const el = vm.$el;
                if (!el) return;
                // Remove existing badges
                el.querySelectorAll('.arhidraw-link-badge').forEach(b => b.remove());
                // Add badges for items with linkedDiagramId
                const svgEl = el.querySelector('svg');
                if (!svgEl) return;
                for (const itemId in sc.itemMap) {
                    const item = sc.itemMap[itemId];
                    if (item.meta && item.meta.linkedDiagramId) {
                        const g = svgEl.querySelector(`g[data-svg-item-container-id="${itemId}"]`);
                        if (!g) continue;
                        const badge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                        badge.classList.add('arhidraw-link-badge');
                        const bx = item.area.w - 4;
                        const by = -4;
                        badge.setAttribute('transform', `translate(${bx}, ${by})`);
                        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                        circle.setAttribute('cx', '0');
                        circle.setAttribute('cy', '0');
                        circle.setAttribute('r', '12');
                        circle.setAttribute('fill', '#6366f1');
                        circle.setAttribute('stroke', 'white');
                        circle.setAttribute('stroke-width', '2');
                        badge.appendChild(circle);
                        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                        txt.setAttribute('x', '0');
                        txt.setAttribute('y', '5');
                        txt.setAttribute('text-anchor', 'middle');
                        txt.setAttribute('fill', 'white');
                        txt.setAttribute('font-size', '14');
                        txt.setAttribute('font-weight', 'bold');
                        txt.setAttribute('font-family', 'sans-serif');
                        txt.setAttribute('style', 'pointer-events:none');
                        txt.textContent = 'L';
                        badge.appendChild(txt);
                        g.appendChild(badge);
                    }
                }
            },

            destroy() {
                vm.$destroy();
            }
        };
    }
}
