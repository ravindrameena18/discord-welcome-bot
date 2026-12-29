window.showProfitAnalysis = function(root, api, esc, range) {
  root.innerHTML = `<div class="cards"><div class="card">Match Profit<strong id="gross"></strong><small>Entry fees less prizes</small></div><div class="card"><span id="expenseTitle">Expenses</span><strong class="neg" id="expense"></strong><small id="count"></small></div><div class="card"><span id="netTitle">Profit</span><strong id="net"></strong><small id="netDetail"></small></div></div>
<section><div class="row pad"><h2>Expense Breakdown</h2><p id="expenseDetail"></p></div><div class="scroll"><table><thead><tr><th>Expense type</th><th class="share">Share of expense</th><th>Transactions</th><th>Amount</th></tr></thead><tbody id="breakdown"></tbody><tfoot id="total"></tfoot></table></div></section>
<section><div class="row pad"><h2>Bonus Transaction History</h2><div class="tools"><input maxlength="80" id="search" type="search" placeholder="Name, @username or mobile" aria-label="Name, @username or mobile"><button id="bonusToggle" aria-haspopup="menu" aria-controls="bonusList" aria-expanded="false"></button><div popover id="bonusList" role="menu" aria-label="Bonus type"></div><select hidden id="type" aria-label="Bonus type"><option value="">All Bonus Types</option></select></div></div>
<div class="scroll"><table><thead><tr><th>Date & time (IST)</th><th>Player name</th><th>Mobile number</th><th>Bonus type</th><th>Amount</th></tr></thead><tbody id="historyRows"></tbody></table></div><footer class="row pad"><p id="summary"></p><div id="pages"></div></footer></section>
`;
  const $ = id => root.querySelector("#" + id);
  const colors = ["#f7c756","#79afff","#b794ff","#4ed09a","#ff9668","#61d2e4","#fa85ac","#f4ba70","#cbb6ff"];
  const money = value => (value < 0 ? "−" : "") + "₹" + Math.abs(value).toLocaleString("en-IN");
  const time = new Intl.DateTimeFormat("en-IN", {timeZone:"Asia/Kolkata", dateStyle:"medium", timeStyle:"short"});
  function setupMenu(types) {
    types.forEach((label,i) => $("type").add(new Option(label,i)));
const source=$('type'),toggle=$('bonusToggle'),menu=$('bonusList');
const choices=Array.from(source.options,(opt,index)=>{
 const btn=document.createElement('button');
 btn.setAttribute('role','menuitemradio');
 const dot=document.createElement('i');dot.style.setProperty('--dot',colors[index-1]||'transparent');
 btn.append(dot,opt.text);
 btn.onclick=()=>{source.value=opt.value;syncBonus();menu.hidePopover();toggle.focus({preventScroll:true});load(1)};
 menu.append(btn);if(!index)menu.append(document.createElement('hr'));return btn
});
function syncBonus(){
 toggle.textContent=source.selectedOptions[0].text;
 choices.forEach((b,i)=>b.setAttribute('aria-checked',String(i===source.selectedIndex)))
}
function positionBonus(){
 if(!menu.matches(':popover-open'))return;
 const r=toggle.getBoundingClientRect(),below=innerHeight-r.bottom-16,above=r.top-16;
 const up=below<menu.scrollHeight+2&&above>below;
 Object.assign(menu.style,{width:Math.min(innerWidth-20,Math.max(250,r.width))+'px',maxHeight:Math.max(0,up?above:below)+'px'});
 menu.style.left=Math.max(10,Math.min(innerWidth-10-menu.offsetWidth,r.right-menu.offsetWidth))+'px';
 menu.style.top=(up?r.top-6-menu.offsetHeight:r.bottom+6)+'px'
}
syncBonus();
menu.ontoggle=()=>{toggle.setAttribute('aria-expanded',String(menu.matches(':popover-open')));positionBonus()};
toggle.onclick=()=>{menu.togglePopover();positionBonus();if(menu.matches(':popover-open'))choices[source.selectedIndex].focus({preventScroll:true})};
menu.onkeydown=e=>{
 const i=choices.indexOf(document.activeElement),n=choices.length;
 const next={ArrowDown:(i+1)%n,ArrowUp:(i+n-1)%n,Home:0,End:n-1}[e.key];
 if(Number.isInteger(next)){e.preventDefault();choices[next].focus()}
 if(e.key==='Tab')menu.hidePopover()
};

    menu.addEventListener("beforetoggle", event => {
      const hide = () => menu.hidePopover();
      if (event.newState !== "open") return;
      const events = new AbortController();
      for (const name of ["resize","scroll"]) window.addEventListener(name, hide, {signal:events.signal});
      menu.addEventListener("beforetoggle", () => events.abort(), {once:true});
    });
  }

  function display({gross, groups, payoutGroups, history, count, amount}, page) {
    const expenses = groups.concat(payoutGroups || []);
    const expense = expenses.reduce((n,g) => n + g.amount, 0);
    const transactions = expenses.reduce((n,g) => n + g.count, 0);
    $("expenseTitle").textContent = payoutGroups ? "Total Expenses" : "Total Bonus Expense";
    $("expenseDetail").textContent = payoutGroups ? "Bonuses, salaries and Ad Fund in selected period" : "All bonuses in selected period";
    $("netTitle").textContent = payoutGroups ? "Net Profit" : "Profit After Bonuses";
    $("netDetail").textContent = payoutGroups ? "After bonuses, salaries and Ad Fund" : "Match profit less bonuses credited";
    for (const [id,n] of [["gross",gross],["net",gross-expense]]) {
      $(id).textContent = money(n);
      $(id).className = n < 0 ? "neg" : "pos";
    }
    $("expense").textContent = money(-expense);
    $("count").textContent = transactions + (payoutGroups ? " transactions" : " bonus transactions");
    $("breakdown").innerHTML = expenses.map((g,i) => `
      <tr><td><i class="bar"></i>${esc(g.label)}</td>
      <td class="share"><progress max="${expense || 1}" value="${g.amount}"></progress></td>
      <td>${g.count}</td><td class="neg">${money(-g.amount)}</td></tr>`).join("");
    Array.from($("breakdown").rows).forEach((tr,i) => {
      tr.querySelector(".bar").style.backgroundColor = colors[i];
      tr.querySelector("progress").style.accentColor = colors[i];
    });
    $("total").innerHTML = `<tr><th>Total expense</th><th class="share"></th><th>${transactions}</th><th class="neg">${money(-expense)}</th></tr>`;
    $("historyRows").innerHTML = history.map(r => `
      <tr><td>${esc(time.format(new Date(r.date)))}</td><td><b>${esc(r.name)}</b>${r.discordUsername ? `<small>${esc(r.discordUsername)}</small>` : ""}</td>
      <td>${esc(r.phone || "—")}</td><td><span>${esc(groups[r.k].label)}</span><small>${esc(r.detail)}</small></td>
      <td class="neg">${money(-r.amount)}</td></tr>`).join("") || '<tr><td colspan="5">No matching bonus transactions</td></tr>';
    history.forEach((r,i) => $("historyRows").rows[i].querySelector("span").style.color = colors[r.k]);
    $("summary").textContent = count + " results · " + money(-amount);
    const max = Math.ceil(count/10);
    $("pages").replaceChildren();
    function button(label,n) {
      const b = document.createElement("button");
      b.textContent = label;
      b.disabled = n < 1 || n > max || n === page;
      if (n === page) b.className = "selected";
      b.onclick = () => load(n);
      $("pages").append(b);
    }
    if (max > 1) {
      button("Previous",page-1);
      for (let i=Math.max(1,page-2);i<=Math.min(max,page+2);i++) button(i,i);
      button("Next",page+1);
    }
  }

  let seq = 0, timer, ready = false;
  async function load(page) {
    clearTimeout(timer);
    if (!root.isConnected) return;
    const current = ++seq;
    const shape = '<span aria-hidden="true" class="skeleton-shape"></span>';
    const placeholder = id => { $(id).innerHTML = shape; };
    const line = (cells, cls) => '<tr aria-hidden="true" class="analysis-loading">' +
      Array.from({length:cells}, (_,i) => '<td' + (cls && i===1 ? ' class="share"' : '') + '>' + shape + '</td>').join("") + '</tr>';
    if (!ready) {
      for (const id of ["gross","expense","net","count","bonusToggle"]) placeholder(id);
      $("bonusToggle").disabled = true;
      $("breakdown").innerHTML = line(4,true).repeat(7);
      $("total").innerHTML = line(4,true);
    }
    placeholder("summary");
    $("historyRows").innerHTML = line(5,false).repeat(5);
    $("pages").replaceChildren();
    try {
      const data = await api("/profit-analysis", {method:"POST", body:{
        ...range, page, query:$("search").value, type:$("type").value
      }});
      if (current !== seq || !root.isConnected) return;
      if (!ready) {
        setupMenu(data.groups.map(g=>g.label));
        $("bonusToggle").disabled = false;
        ready = true;
      }
      display(data,page);
    } catch (error) {
      if (current !== seq || !root.isConnected) return;
      $("historyRows").replaceChildren();
      $("summary").textContent = error.message;
      if (!ready) {
        for (const id of ["gross","expense","net","count","bonusToggle"]) $(id).textContent = "—";
        $("total").replaceChildren();
        $("breakdown").innerHTML = '<tr><td colspan="4">Could not load Profit Analysis.</td></tr>';
      }
      const retry = document.createElement("button");
      retry.textContent = "Retry";
      retry.onclick = () => load(page);
      $("pages").replaceChildren(retry);
    }
  }
  $("search").oninput = () => {
    seq++;
    clearTimeout(timer);
    timer = setTimeout(()=>load(1),350);
  };
  return load(1);
};
