// Keep the page URL and its scroll position while a modal is in front.
(() => {
    const key = 'gyroDialogDepth';
    const stack = [];
    let restoring = false;
    const depth = () => history.state?.[key] || 0;
    const thread = node => node.id === 'connect' && node.classList.contains('messenger-child');
    const ruleDetail = node => node.classList.contains('game-rules-detail');
    const child = node => node.classList.contains('settings-child');
    // A reload does not restore the actual dialogs.
    if (depth()) {
        const state = {...history.state};
        delete state[key];
        history.replaceState(state, '');
    }

    function sync() {
        if (restoring) return;
        const missing = stack.findIndex(layer => !layer.node.open || !layer.node.isConnected ||
            (layer.ruleDetail && !ruleDetail(layer.node)) || (layer.thread && !thread(layer.node)) || (layer.settingsChild && !child(layer.node)));
        if (missing >= 0) stack.splice(missing);
        for (const node of document.querySelectorAll('dialog[open]')) {
            const base = stack.find(layer => layer.node === node);
            if (!base) {
                stack.push({node, fromSettings: node.classList.contains('account-settings') && !child(node)});
            } else if (!child(node) && node.classList.contains('account-settings')) {
                base.fromSettings = true;
            } else if (base.fromSettings && child(node) && !stack.some(layer => layer.node === node && layer.settingsChild)) {
                stack.push({node, settingsChild: true});
            }
            if (ruleDetail(node) && !stack.some(layer => layer.node === node && layer.ruleDetail)) {
                stack.push({node, ruleDetail:true});
            }
            // Reserve the inbox entry before leaving it, while the user gesture is active.
            if (thread(node) && !stack.some(layer => layer.node === node && layer.thread)) {
                stack.push({node, thread:true});
            }
        }
        // Close, Escape and the in-dialog arrow must also consume their entries.
        if (depth() > stack.length) {
            restoring = true;
            history.go(stack.length - depth());
            return;
        }
        for (let i = depth() + 1; i <= stack.length; i++) {
            history.pushState({...history.state, [key]: i}, '');
        }
    }

    window.addEventListener('popstate', () => {
        if (restoring) {
            restoring = false;
            sync();
            return;
        }
        if (!stack.length) return;
        while (stack.length > depth()) {
            const {node, settingsChild, ruleDetail} = stack.at(-1);
            if (node.open && !node.dispatchEvent(new Event('cancel', {cancelable:true}))) break;
            stack.pop();
            if (!node.open) continue;
            if (settingsChild || ruleDetail) node.querySelector('.settings-back').click();
            else node.close();
        }
        sync();
    });

    new MutationObserver(records => {
        if (records.some(record => record.target instanceof HTMLDialogElement)) sync();
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open','class']});
    sync();
})();
