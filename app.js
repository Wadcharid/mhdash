const SPREADSHEET_ID = '1wR9XOXr3EiwhjCJpWPc-QqwZD2Ikq_aBqYxyUUfX77Q';
const GOOGLE_SHEETS_FEED_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:json&sheet=Data`;

let globalDataRows = [];
let activeTimeframe = 'yesterday';

window.onload = function() {
    initTheme();
    fetchGoogleSheetData();
};

/* ==========================================================================
   Theme Management Logic
   ========================================================================== */
function toggleTheme() {
    const body = document.body;
    const icon = document.getElementById('themeIcon');
    body.classList.toggle('light-theme');
    
    if (body.classList.contains('light-theme')) {
        icon.className = 'fa-solid fa-moon text-slate-700';
        localStorage.setItem('dashboard-theme', 'light');
    } else {
        icon.className = 'fa-solid fa-sun text-amber-400';
        localStorage.setItem('dashboard-theme', 'dark');
    }
}

function initTheme() {
    const savedTheme = localStorage.getItem('dashboard-theme');
    const icon = document.getElementById('themeIcon');
    if (savedTheme === 'light') {
        document.body.classList.add('light-theme');
        icon.className = 'fa-solid fa-moon text-slate-700';
    } else {
        document.body.classList.remove('light-theme');
        icon.className = 'fa-solid fa-sun text-amber-400';
    }
}

/* ==========================================================================
   Data Slicing & Math Aggregations
   ========================================================================== */
function cleanNumber(val) {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return val;
    const sanitized = String(val).replace(/,/g, '').replace(/%/g, '').trim();
    const num = Number(sanitized);
    return isNaN(num) ? 0 : num;
}

function formatDateThai(dateStr) {
    if (!dateStr) return '-';
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
        const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
        const year = parseInt(match[1]) + 543;
        const month = months[parseInt(match[2]) - 1];
        const day = parseInt(match[3]);
        return `${day} ${month} ${year}`;
    }
    return dateStr;
}

function computeMetrics(subRows, timeframeTitle) {
    if (subRows.length === 0) return null;

    const dayCount = subRows.length;
    const lastRow = subRows[dayCount - 1];
    const firstRow = subRows[0];

    let dateLabel = dayCount === 1 
        ? formatDateThai(lastRow.Date) 
        : `${formatDateThai(firstRow.Date)} - ${formatDateThai(lastRow.Date)} (${dayCount} วัน)`;

    const numericalKeys = [
        'rw_cmd_ph1', 'rw_cmd_ph2', 'rw_cmd_ph3', 'rw_cmd_ph4', 'rw_cmd_total',
        'dps_cmd_line.a', 'dps_cmd_line.bc', 'dps_cmd', 'tps_cmd', 'dpstps_cmd_total',
        'sludge_drain_ph1', 'sludge_drain_ph2', 'sludge_drain_ph3', 'sludge_drain_ph4', 'sludge_drain_total',
        'washing_ph1', 'washing_ph2', 'washing_ph3', 'washing_ph4', 'washing_total',
        'kwh_total',
        'alum_tons_ph1', 'alum_tons_ph2', 'alum_tons_ph3', 'alum_tons_ph4',
        'alum_dose_ph1', 'alum_dose_ph2', 'alum_dose_ph3', 'alum_dose_ph4',
        'pac_tons_ph1', 'pac_tons_ph2', 'pac_tons_ph3', 'pac_tons_ph4',
        'pac_dose_ph1', 'pac_dose_ph2', 'pac_dose_ph3', 'pac_dose_ph4',
        'chl_tons_ph1', 'chl_tons_ph2', 'chl_tons_ph3', 'chl_tons_ph4',
        'chl_dose_ph1', 'chl_dose_ph2', 'chl_dose_ph3', 'chl_dose_ph4',
        'poly_tons_ph1', 'poly_tons_ph2', 'poly_tons_ph3', 'poly_tons_ph4',
        'poly_dose_ph1', 'poly_dose_ph2', 'poly_dose_ph3', 'poly_dose_ph4',
        'alum_income', 'pac_income', 'chl_income', 'poly_income'
    ];

    let metrics = { date: dateLabel, days: dayCount, sums: {}, avgs: {}, stocks: {} };
    numericalKeys.forEach(k => metrics.sums[k] = 0);

    let cwtMax = -Infinity, cwtMin = Infinity, waterLossSum = 0;

    subRows.forEach(row => {
        numericalKeys.forEach(k => { metrics.sums[k] += cleanNumber(row[k]); });
        const maxVal = cleanNumber(row['cwt_lv_max']); if (maxVal > cwtMax) cwtMax = maxVal;
        const minVal = cleanNumber(row['cwt_lv_min']); if (minVal < cwtMin) cwtMin = minVal;
        waterLossSum += cleanNumber(row['water_loss']);
    });

    numericalKeys.forEach(k => { metrics.avgs[k] = metrics.sums[k] / dayCount; });
    metrics['cwt_lv_max'] = cwtMax === -Infinity ? 0 : cwtMax;
    metrics['cwt_lv_min'] = cwtMin === Infinity ? 0 : cwtMin;
    metrics['water_loss'] = waterLossSum / dayCount;

    // สูตรคำนวณประสิทธิภาพพลังงานจำเพาะ SEC = (sum(kwh_total) / sum(dpstps_cmd_total)) * 1000
    const totalWaterOut = metrics.sums['dpstps_cmd_total'];
    metrics['sec'] = totalWaterOut > 0 ? (metrics.sums['kwh_total'] / totalWaterOut) * 1000 : 0;

    // ยอดคงเหลือคลังพัสดุวัตถุดิบ (Stock 24:00 น.) ยึดตามบันทึกของบรรทัดวันล่าสุด[cite: 1]
    const stockKeys = ['alum_stock_2400', 'pac_stock_2400', 'chl_stock_2400', 'poly_stock_2400'];
    stockKeys.forEach(k => {
        metrics.stocks[k] = cleanNumber(lastRow[k]);
    });

    return metrics;
}

/* ==========================================================================
   Google Sheet API Connector Fetcher
   ========================================================================== */
async function fetchGoogleSheetData() {
    const syncIcon = document.getElementById('syncIcon');
    const syncStatus = document.getElementById('syncStatus');
    const syncIndicator = document.getElementById('syncIndicator');
    
    syncIcon.classList.add('animate-spin');
    syncStatus.innerText = 'กำลังดึงข้อมูลสดจากชีต Data...';
    syncStatus.className = 'text-amber-400';
    syncIndicator.className = 'inline-block w-2 h-2 rounded-full bg-amber-500 animate-pulse';

    try {
        const response = await fetch(GOOGLE_SHEETS_FEED_URL);
        if (!response.ok) throw new Error('Network response not OK');

        const rawText = await response.text();
        const cleanJsonText = rawText.substring(rawText.indexOf('{'), rawText.lastIndexOf('}') + 1);
        const parsedJson = JSON.parse(cleanJsonText);

        if (parsedJson && parsedJson.table && parsedJson.table.rows) {
            const rows = parsedJson.table.rows;
            const cols = parsedJson.table.cols;

            let colMap = {};
            cols.forEach((col, idx) => {
                const label = col.label ? col.label.trim().toLowerCase() : '';
                if (label) colMap[label] = idx;
            });

            if (!colMap['date'] && rows.length > 0 && rows[0].c) {
                rows[0].c.forEach((cell, idx) => {
                    if (cell && (cell.v || cell.f)) {
                        colMap[String(cell.v || cell.f).trim().toLowerCase()] = idx;
                    }
                });
            }

            const targetKeys = [
                'Date', 'rw_cmd_ph1', 'rw_cmd_ph2', 'rw_cmd_ph3', 'rw_cmd_ph4', 'rw_cmd_total',
                'dps_cmd_line.a', 'dps_cmd_line.bc', 'dps_cmd', 'tps_cmd', 'dpstps_cmd_total',
                'cwt_lv_max', 'cwt_lv_min', 'water_loss',
                'sludge_drain_ph1', 'sludge_drain_ph2', 'sludge_drain_ph3', 'sludge_drain_ph4', 'sludge_drain_total',
                'washing_ph1', 'washing_ph2', 'washing_ph3', 'washing_ph4', 'washing_total',
                'kwh_total',
                'alum_tons_ph1', 'alum_tons_ph2', 'alum_tons_ph3', 'alum_tons_ph4',
                'alum_dose_ph1', 'alum_dose_ph2', 'alum_dose_ph3', 'alum_dose_ph4',
                'pac_tons_ph1', 'pac_tons_ph2', 'pac_tons_ph3', 'pac_tons_ph4',
                'pac_dose_ph1', 'pac_dose_ph2', 'pac_dose_ph3', 'pac_dose_ph4',
                'chl_tons_ph1', 'chl_tons_ph2', 'chl_tons_ph3', 'chl_tons_ph4',
                'chl_dose_ph1', 'chl_dose_ph2', 'chl_dose_ph3', 'chl_dose_ph4',
                'poly_tons_ph1', 'poly_tons_ph2', 'poly_tons_ph3', 'poly_tons_ph4',
                'poly_dose_ph1', 'poly_dose_ph2', 'poly_dose_ph3', 'poly_dose_ph4',
                'alum_stock_2400', 'pac_stock_2400', 'chl_stock_2400', 'poly_stock_2400',
                'alum_income', 'pac_income', 'chl_income', 'poly_income'
            ];

            const dateIdx = colMap['date'] !== undefined ? colMap['date'] : 0;
            let dataRows = [];

            rows.forEach(row => {
                if (!row.c || !row.c[dateIdx]) return;
                const cellDate = row.c[dateIdx];
                let dateVal = cellDate.v !== null ? cellDate.v : cellDate.f;
                if (!dateVal || String(dateVal).trim().toLowerCase() === 'date') return;

                // ดักบั๊กแปลงฟอร์แมตวัตถุ Date(YYYY,M,D) ของ Google Sheet ให้กลายเป็น ISO สากลเพื่อความถูกต้องยามคัดกรอง[cite: 1]
                let formattedDateStr = String(dateVal).trim();
                
                if (formattedDateStr.includes('Date(')) {
                    const matches = formattedDateStr.match(/Date\((\d+),(\d+),(\d+)\)/);
                    if (matches) {
                        const y = matches[1];
                        const m = String(parseInt(matches[2]) + 1).padStart(2, '0');
                        const d = String(parseInt(matches[3])).padStart(2, '0');
                        formattedDateStr = `${y}-${m}-${d}`;
                    }
                } else {
                    const matchStandard = formattedDateStr.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
                    if (!matchStandard) {
                        const parsedObjDate = new Date(formattedDateStr);
                        if (!isNaN(parsedObjDate.getTime())) {
                            formattedDateStr = parsedObjDate.toISOString().split('T')[0];
                        }
                    }
                }

                let rowObj = {};
                targetKeys.forEach(key => {
                    const idx = colMap[key.toLowerCase()];
                    if (idx !== undefined && row.c[idx]) {
                        const cell = row.c[idx];
                        rowObj[key] = (cell.v !== null && cell.v !== undefined) ? cell.v : cell.f;
                    } else {
                        rowObj[key] = null;
                    }
                });

                rowObj['Date'] = formattedDateStr;
                dataRows.push(rowObj);
            });

            dataRows.sort((a, b) => a.Date.localeCompare(b.Date));
            if (dataRows.length === 0) throw new Error('No valid rows mapped');

            globalDataRows = dataRows;
            changeTimeframe(activeTimeframe);
            
            syncStatus.innerText = 'อัปเดตข้อมูลจากชีตสำเร็จเรียบร้อยแล้ว';
            syncStatus.className = 'text-emerald-400 font-bold';
            syncIndicator.className = 'inline-block w-2 h-2 rounded-full bg-emerald-500';
        } else {
            throw new Error('Invalid JSON structure');
        }
    } catch (err) {
        console.warn('Google Sheets Live Sync Error:', err);
        syncStatus.innerText = 'เกิดข้อผิดพลาดในการโหลดข้อมูลสด';
        syncStatus.className = 'text-rose-400 font-bold';
        syncIndicator.className = 'inline-block w-2 h-2 rounded-full bg-rose-500';
    } finally {
        setTimeout(() => {
            syncIcon.classList.remove('animate-spin');
        }, 800);
    }
}

/* ==========================================================================
   Filter Applications Controller
   ========================================================================== */
function changeTimeframe(key) {
    if (globalDataRows.length === 0) return;
    activeTimeframe = key;

    // แก้ไขระบบล้างสีไฮไลต์ปุ่ม: เปลี่ยนเป็นตัวพิมพ์เล็กทั้งหมดเพื่อไม่ให้ระบบสะดุดพัง[cite: 1]
    const presetButtons = ['yesterday', '7days', '30days', 'lastMonth', '6months', '1year'];
    presetButtons.forEach(btnKey => {
        const btn = document.getElementById(`tf-${btnKey}`);
        if (btn) {
            btn.classList.remove('bg-sky-600', 'text-white');
            btn.classList.add('text-slate-400', 'hover:bg-slate-900');
        }
    });

    const activeBtn = document.getElementById(`tf-${key}`);
    if (activeBtn) {
        activeBtn.classList.remove('text-slate-400', 'hover:bg-slate-900');
        activeBtn.classList.add('bg-sky-600', 'text-white');
    }

    let subRows = [];
    const lastIdx = globalDataRows.length - 1;

    if (key === 'yesterday') {
        subRows = [globalDataRows[lastIdx]];
    } else if (key === '7days') {
        subRows = globalDataRows.slice(-7);
    } else if (key === '30days') {
        subRows = globalDataRows.slice(-30);
    } else if (key === 'lastMonth') {
        const maxDate = new Date(globalDataRows[lastIdx].Date);
        let year = maxDate.getFullYear(), month = maxDate.getMonth() - 1;
        if (month < 0) { month = 11; year -= 1; }
        const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
        subRows = globalDataRows.filter(r => r.Date.startsWith(prefix));
        if (subRows.length === 0) subRows = globalDataRows.slice(-30);
    } else if (key === '6months') {
        subRows = globalDataRows.slice(-180);
    } else if (key === '1year') {
        subRows = globalDataRows.slice(-365);
    }

    const metrics = computeMetrics(subRows, key);
    if (metrics) applyDatasetToUI(metrics);
}

function applyDateRange() {
    if (globalDataRows.length === 0) return;
    const startInput = document.getElementById('startDate').value;
    const endInput = document.getElementById('endDate').value;

    if (!startInput || !endInput) { alert('กรุณาระบุวันที่ให้ครบถ้วนครับ'); return; }

    const presetButtons = ['yesterday', '7days', '30days', 'lastMonth', '6months', '1year'];
    presetButtons.forEach(btnKey => {
        const btn = document.getElementById(`tf-${btnKey}`);
        if (btn) {
            btn.classList.remove('bg-sky-600', 'text-white');
            btn.classList.add('text-slate-400', 'hover:bg-slate-900');
        }
    });

    const filtered = globalDataRows.filter(r => r.Date >= startInput && r.Date <= endInput);
    if (filtered.length === 0) { alert('ไม่พบข้อมูลในช่วงวันที่ระบุครับ'); return; }

    activeTimeframe = 'custom';
    const metrics = computeMetrics(filtered, 'custom');
    if (metrics) applyDatasetToUI(metrics);
}

/* ==========================================================================
   UI Renderer Elements Injector
   ========================================================================== */
function applyDatasetToUI(metrics) {
    document.getElementById('currentDate').innerText = metrics.date;
    const showAvg = metrics.days > 1;
    
    const toLoc = (v) => (v !== undefined && v !== null) ? Math.round(v).toLocaleString() : '-';
    const toLocDec = (v) => (v !== undefined && v !== null) ? Number(v).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2}) : '-';
    
    // ปรับปรุงการแสดงผล Inline: รวมค่า Sum และ Average มาโชว์บรรทัดเดียวกัน ล็อกมิติตารางให้เสถียร[cite: 4]
    function cellHtml(sumVal, avgVal, isDecimal = false) {
        const fmt = isDecimal ? toLocDec : toLoc;
        let html = `<span class="font-mono font-semibold text-slate-100">${fmt(sumVal)}</span>`;
        if (showAvg) {
            html += ` <span class="text-[10px] text-slate-400 font-normal ml-1">(${fmt(avgVal)})</span>`;
        }
        return html;
    }

    document.getElementById('rawWaterVal').innerText = toLoc(metrics.sums.rw_cmd_total);
    document.getElementById('serviceWaterVal').innerText = toLoc(metrics.sums.dpstps_cmd_total);
    
    const rawAvgEl = document.getElementById('rawWaterAvg');
    const servAvgEl = document.getElementById('serviceWaterAvg');
    if (showAvg) {
        rawAvgEl.innerText = `เฉลี่ย: ${toLoc(metrics.avgs.rw_cmd_total)} /วัน`; rawAvgEl.classList.remove('hidden');
        servAvgEl.innerText = `เฉลี่ย: ${toLoc(metrics.avgs.dpstps_cmd_total)} /วัน`; servAvgEl.classList.remove('hidden');
    } else {
        rawAvgEl.classList.add('hidden'); servAvgEl.classList.add('hidden');
    }

    document.getElementById('cwtMaxVal').innerText = Number(metrics.cwt_lv_max).toFixed(2);
    document.getElementById('cwtMinVal').innerText = Number(metrics.cwt_lv_min).toFixed(2);
    document.getElementById('waterLossVal').innerText = `${Number(metrics.water_loss).toFixed(2)}%`;
    document.getElementById('secVal').innerText = metrics.sec !== undefined ? Number(metrics.sec).toFixed(4) : '-';

    // 1. Render Table: Raw Water Station
    const rawPhases = ['rw_cmd_ph1', 'rw_cmd_ph2', 'rw_cmd_ph3', 'rw_cmd_ph4'];
    let rawHtml = '';
    rawPhases.forEach((p, idx) => {
        rawHtml += `<tr><td class="py-2 font-medium text-slate-400">Ph ${idx + 1}</td><td class="py-2 text-right">${cellHtml(metrics.sums[p], metrics.avgs[p])}</td></tr>`;
    });
    document.getElementById('rawWaterTableBody').innerHTML = rawHtml;

    // 2. Render Table: Chemical Dosing Sections (ปรับปรุงฝั่งความจุเคมีให้เป็นแนวนอน Inline เช่นกัน)[cite: 4]
    function generateChemicalTableHtml(prefix) {
        let html = '';
        let totalTonsSum = 0;
        let totalTonsAvg = 0;

        for (let idx = 1; idx <= 4; idx++) {
            const tonsSum = metrics.sums[`${prefix}_tons_ph${idx}`];
            const tonsAvg = metrics.avgs[`${prefix}_tons_ph${idx}`];
            const doseAvg = metrics.avgs[`${prefix}_dose_ph${idx}`];

            totalTonsSum += tonsSum;
            totalTonsAvg += tonsAvg;

            let tonsCell = `<span class="font-mono font-semibold text-slate-100">${toLocDec(tonsSum)}</span>`;
            if (showAvg) {
                tonsCell += ` <span class="text-[10px] text-slate-400 font-normal ml-1">(${toLocDec(tonsAvg)})</span>`;
            }

            html += `
                <tr>
                    <td class="py-1.5 font-medium text-slate-400">Ph ${idx}</td>
                    <td class="py-1.5 text-right">${tonsCell}</td>
                    <td class="py-1.5 text-right font-mono font-semibold text-amber-500">${toLocDec(doseAvg)}</td>
                </tr>
            `;
        }

        let totalTonsCell = `<span class="font-mono font-bold text-slate-100">${toLocDec(totalTonsSum)}</div>`;
        if (showAvg) {
            totalTonsCell += ` <span class="text-[10px] text-slate-400 font-normal ml-1">(${toLocDec(totalTonsAvg)})</span>`;
        }

        html += `
            <tr class="bg-slate-900/60 font-bold border-t border-slate-800">
                <td class="py-1.5 text-slate-200">Total</td>
                <td class="py-1.5 text-right">${totalTonsCell}</td>
                <td class="py-1.5 text-right font-mono text-slate-500">-</td>
            </tr>
        `;
        return html;
    }

    const chemicals = ['alum', 'pac', 'chl', 'poly'];
    chemicals.forEach(chem => {
        document.getElementById(`${chem}TableBody`).innerHTML = generateChemicalTableHtml(chem);
        document.getElementById(`${chem}Income`).innerText = toLocDec(metrics.sums[`${chem}` + '_income']);
        document.getElementById(`${chem}Stock`).innerText = toLocDec(metrics.stocks[`${chem}` + '_stock_2400']);
    });

    // 3. Render Table: Service Station
    document.getElementById('serviceWaterTableBody').innerHTML = `
        <tr><td class="py-2 font-medium text-slate-300">Line A</td><td class="py-2 text-right text-sky-400">${cellHtml(metrics.sums["dps_cmd_line.a"], metrics.avgs["dps_cmd_line.a"])}</td></tr>
        <tr><td class="py-2 font-medium text-slate-300">Line B+C</td><td class="py-2 text-right text-sky-400">${cellHtml(metrics.sums["dps_cmd_line.bc"], metrics.avgs["dps_cmd_line.bc"])}</td></tr>
        <tr class="bg-slate-900/40"><td class="py-2 font-semibold text-emerald-400">Distribution</td><td class="py-2 text-right text-emerald-400 font-bold">${cellHtml(metrics.sums["dps_cmd"], metrics.avgs["dps_cmd"])}</td></tr>
        <tr class="bg-slate-900/40"><td class="py-2 font-semibold text-indigo-400">Transmission</td><td class="py-2 text-right text-indigo-400 font-bold">${cellHtml(metrics.sums["tps_cmd"], metrics.avgs["tps_cmd"])}</td></tr>`;

    // 4. Render Table: Sludge & Washing Section (แก้ไขคำผิดจาก warning เป็น washing แล้วเรียบร้อยครับ)[cite: 4]
    let sludgeHtml = '';
    for(let idx=1; idx<=4; idx++) {
        sludgeHtml += `<div class="flex justify-between text-slate-400"><span>Ph ${idx}</span><span class="text-right">${cellHtml(metrics.sums[`sludge_drain_ph${idx}`], metrics.avgs[`sludge_drain_ph${idx}`], true)}</span></div>`;
    }
    sludgeHtml += `<div class="flex justify-between border-t border-slate-800/60 pt-1 mt-1 font-bold text-teal-300"><span>Total</span><span class="text-right">${cellHtml(metrics.sums['sludge_drain_total'], metrics.avgs['sludge_drain_total'], true)}</span></div>`;
    document.getElementById('sludgeContainer').innerHTML = sludgeHtml;

    let washingHtml = '';
    for(let idx=1; idx<=4; idx++) {
        washingHtml += `<div class="flex justify-between text-slate-400"><span>Ph ${idx}</span><span class="text-right">${cellHtml(metrics.sums[`washing_ph${idx}`], metrics.avgs[`washing_ph${idx}`], true)}</span></div>`;
    }
    washingHtml += `<div class="flex justify-between border-t border-slate-800/60 pt-1 mt-1 font-bold text-sky-300"><span>Total</span><span class="text-right">${cellHtml(metrics.sums['washing_total'], metrics.avgs['washing_total'], true)}</span></div>`;
    document.getElementById('washingContainer').innerHTML = washingHtml;
}